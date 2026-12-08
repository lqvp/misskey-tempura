/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { RegistryItemsRepository } from '@/models/_.js';
import { MiRegistryItem } from '@/models/RegistryItem.js';
import type { MiUser } from '@/models/User.js';
import { IdService } from '@/core/IdService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { isDuplicateKeyValueError } from '@/misc/is-duplicate-key-value-error.js';
import { bindThis } from '@/decorators.js';

export class RegistryConflictError extends Error {
	constructor(public readonly current: MiRegistryItem | null) {
		super('Registry item conflict');
	}
}

export class RegistryValueTooLargeError extends Error {
	constructor(
		public readonly size: number,
		public readonly maxSize: number,
	) {
		super('Registry value is too large');
	}
}

export const REGISTRY_VALUE_MAX_BYTES = 768 * 1024;

type RegistryWriteResult = {
	revision: number;
	updatedAt: Date;
};

type RegistryCoordinateHashes = {
	keyHash: string;
	scopeHash: string;
	domainHash: string | null;
};

function returningRows(result: unknown): MiRegistryItem[] {
	if (Array.isArray(result) && Array.isArray(result[0])) return result[0] as MiRegistryItem[];
	return result as MiRegistryItem[];
}

function serializeRegistryValue(value: any): string {
	return JSON.stringify(value === undefined ? null : value);
}

function sha256Hex(value: string): string {
	return createHash('sha256').update(value, 'utf8').digest('hex');
}

function coordinateHashes(domain: string | null, scope: string[], key: string): RegistryCoordinateHashes {
	return {
		keyHash: sha256Hex(key),
		scopeHash: sha256Hex(JSON.stringify(scope)),
		domainHash: domain == null ? null : sha256Hex(domain),
	};
}

@Injectable()
export class RegistryApiService {
	constructor(
		@Inject(DI.registryItemsRepository)
		private registryItemsRepository: RegistryItemsRepository,

		private idService: IdService,
		private globalEventService: GlobalEventService,
	) {
	}

	private async insertItem(userId: MiUser['id'], domain: string | null, scope: string[], key: string, value: any): Promise<MiRegistryItem> {
		const hashes = coordinateHashes(domain, scope, key);
		const result = await this.registryItemsRepository.query(
			`INSERT INTO "registry_item" ("id", "updatedAt", "userId", "key", "value", "scope", "domain", "revision", "keyHash", "scopeHash", "domainHash")
			 VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, 1, $8, $9, $10)
			 RETURNING *`,
			[this.idService.gen(), new Date(), userId, key, serializeRegistryValue(value), scope, domain, hashes.keyHash, hashes.scopeHash, hashes.domainHash],
		);
		return returningRows(result)[0];
	}

	private async updateItem(userId: MiUser['id'], domain: string | null, scope: string[], key: string, value: any, expectedRevision?: number): Promise<MiRegistryItem | null> {
		const hashes = coordinateHashes(domain, scope, key);
		const params: unknown[] = [userId, domain, scope, key, new Date(), serializeRegistryValue(value), hashes.keyHash, hashes.scopeHash, hashes.domainHash];
		let sql = `UPDATE "registry_item"
			SET "updatedAt" = $5, "value" = $6::jsonb, "revision" = "revision" + 1
			WHERE "userId" = $1
				AND (("domain" = $2) OR ($2::varchar IS NULL AND "domain" IS NULL))
				AND "scope" = $3
				AND "key" = $4
				AND "keyHash" = $7
				AND "scopeHash" = $8
				AND (("domainHash" = $9) OR ($9::varchar IS NULL AND "domainHash" IS NULL))
				AND "deletedAt" IS NULL`;

		if (expectedRevision != null) {
			params.push(expectedRevision);
			sql += ' AND "revision" = $10';
		}

		sql += ' RETURNING *';

		const result = await this.registryItemsRepository.query(sql, params);
		return returningRows(result)[0] ?? null;
	}

	private async reviveItem(userId: MiUser['id'], domain: string | null, scope: string[], key: string, value: any): Promise<MiRegistryItem | null> {
		const hashes = coordinateHashes(domain, scope, key);
		const result = await this.registryItemsRepository.query(
			`UPDATE "registry_item"
			SET "updatedAt" = $5, "value" = $6::jsonb, "revision" = "revision" + 1, "deletedAt" = NULL
			WHERE "userId" = $1
				AND (("domain" = $2) OR ($2::varchar IS NULL AND "domain" IS NULL))
				AND "scope" = $3
				AND "key" = $4
				AND "keyHash" = $7
				AND "scopeHash" = $8
				AND (("domainHash" = $9) OR ($9::varchar IS NULL AND "domainHash" IS NULL))
				AND "deletedAt" IS NOT NULL
			RETURNING *`,
			[userId, domain, scope, key, new Date(), serializeRegistryValue(value), hashes.keyHash, hashes.scopeHash, hashes.domainHash],
		);
		return returningRows(result)[0] ?? null;
	}

	private async createItem(userId: MiUser['id'], domain: string | null, scope: string[], key: string, value: any): Promise<MiRegistryItem> {
		const revived = await this.reviveItem(userId, domain, scope, key, value);
		if (revived != null) return revived;
		return this.insertItem(userId, domain, scope, key, value);
	}

	@bindThis
	public async set(userId: MiUser['id'], domain: string | null, scope: string[], key: string, value: any, expectedRevision?: number | null): Promise<RegistryWriteResult> {
		// TODO: 作成できるキーの数を制限する
		const serializedSize = Buffer.byteLength(serializeRegistryValue(value), 'utf8');
		if (serializedSize > REGISTRY_VALUE_MAX_BYTES) {
			throw new RegistryValueTooLargeError(serializedSize, REGISTRY_VALUE_MAX_BYTES);
		}

		let item: MiRegistryItem | null = null;

		if (expectedRevision === undefined) {
			const current = await this.getItem(userId, domain, scope, key);
			if (current != null) {
				item = await this.updateItem(userId, domain, scope, key, value);
				if (item == null) {
					// A concurrent remove can turn the row into a tombstone between the
					// read and unconditional update. Treat that as create/recreate rather
					// than dropping the caller's write.
					item = await this.createItem(userId, domain, scope, key, value);
				}
			} else {
				try {
					item = await this.createItem(userId, domain, scope, key, value);
				} catch (err) {
					if (!isDuplicateKeyValueError(err)) throw err;

					// expectedRevision省略時は従来通りupsertする。unique制約導入後に
					// insertと競合した場合だけupdateへフォールバックする。
					item = await this.updateItem(userId, domain, scope, key, value);
				}
			}
		} else if (expectedRevision === null) {
			try {
				item = await this.createItem(userId, domain, scope, key, value);
			} catch (err) {
				if (!isDuplicateKeyValueError(err)) throw err;
				throw new RegistryConflictError(await this.getItem(userId, domain, scope, key));
			}
		} else {
			item = await this.updateItem(userId, domain, scope, key, value, expectedRevision);
			if (item == null) {
				throw new RegistryConflictError(await this.getItem(userId, domain, scope, key));
			}
		}

		if (item == null) {
			throw new Error('Failed to write registry item');
		}

		if (domain == null) {
			// TODO: サードパーティアプリが傍受出来てしまうのでどうにかする
			this.globalEventService.publishMainStream(userId, 'registryUpdated', {
				scope: scope,
				key: key,
				value: value,
				revision: item.revision,
				updatedAt: item.updatedAt instanceof Date ? item.updatedAt.toISOString() : item.updatedAt,
			});
		}

		return {
			revision: item.revision,
			updatedAt: item.updatedAt instanceof Date ? item.updatedAt : new Date(item.updatedAt),
		};
	}

	@bindThis
	public async getItem(userId: MiUser['id'], domain: string | null, scope: string[], key: string): Promise<MiRegistryItem | null> {
		const hashes = coordinateHashes(domain, scope, key);
		const query = this.registryItemsRepository.createQueryBuilder('item')
			.where(domain == null ? 'item.domain IS NULL' : 'item.domain = :domain', { domain: domain })
			.andWhere('item.userId = :userId', { userId: userId })
			.andWhere('item.key = :key', { key: key })
			.andWhere('item.scope = :scope', { scope: scope })
			.andWhere('item.keyHash = :keyHash', { keyHash: hashes.keyHash })
			.andWhere('item.scopeHash = :scopeHash', { scopeHash: hashes.scopeHash })
			.andWhere(domain == null ? 'item.domainHash IS NULL' : 'item.domainHash = :domainHash', { domainHash: hashes.domainHash })
			.andWhere('item.deletedAt IS NULL');

		const item = await query.limit(1).getOne();

		return item;
	}

	@bindThis
	public async getAllItemsOfScope(userId: MiUser['id'], domain: string | null, scope: string[]): Promise<MiRegistryItem[]> {
		const query = this.registryItemsRepository.createQueryBuilder('item');
		query.where(domain == null ? 'item.domain IS NULL' : 'item.domain = :domain', { domain: domain });
		query.andWhere('item.userId = :userId', { userId: userId });
		query.andWhere('item.scope = :scope', { scope: scope });
		query.andWhere('item.deletedAt IS NULL');

		const items = await query.getMany();

		return items;
	}

	@bindThis
	public async getAllKeysOfScope(userId: MiUser['id'], domain: string | null, scope: string[]): Promise<string[]> {
		const query = this.registryItemsRepository.createQueryBuilder('item');
		query.select('item.key');
		query.where(domain == null ? 'item.domain IS NULL' : 'item.domain = :domain', { domain: domain });
		query.andWhere('item.userId = :userId', { userId: userId });
		query.andWhere('item.scope = :scope', { scope: scope });
		query.andWhere('item.deletedAt IS NULL');

		const items = await query.getMany();

		return items.map(x => x.key);
	}

	@bindThis
	public async getAllScopeAndDomains(userId: MiUser['id']): Promise<{ domain: string | null; scopes: string[][] }[]> {
		const query = this.registryItemsRepository.createQueryBuilder('item')
			.select(['item.scope', 'item.domain'])
			.where('item.userId = :userId', { userId: userId })
			.andWhere('item.deletedAt IS NULL');

		const items = await query.getMany();

		const res = [] as { domain: string | null; scopes: string[][] }[];

		for (const item of items) {
			const target = res.find(x => x.domain === item.domain);
			if (target) {
				if (target.scopes.some(scope => scope.join('.') === item.scope.join('.'))) continue;
				target.scopes.push(item.scope);
			} else {
				res.push({
					domain: item.domain,
					scopes: [item.scope],
				});
			}
		}

		return res;
	}

	@bindThis
	public async remove(userId: MiUser['id'], domain: string | null, scope: string[], key: string) {
		const hashes = coordinateHashes(domain, scope, key);
		const result = await this.registryItemsRepository.query(
			`UPDATE "registry_item"
			SET "updatedAt" = $5, "value" = NULL, "revision" = "revision" + 1, "deletedAt" = $5
			WHERE "userId" = $1
				AND (("domain" = $2) OR ($2::varchar IS NULL AND "domain" IS NULL))
				AND "scope" = $3
				AND "key" = $4
				AND "keyHash" = $6
				AND "scopeHash" = $7
				AND (("domainHash" = $8) OR ($8::varchar IS NULL AND "domainHash" IS NULL))
				AND "deletedAt" IS NULL
			RETURNING *`,
			[userId, domain, scope, key, new Date(), hashes.keyHash, hashes.scopeHash, hashes.domainHash],
		);
		const item = returningRows(result)[0] as MiRegistryItem | undefined;
		if (item != null && domain == null) {
			this.globalEventService.publishMainStream(userId, 'registryRemoved', {
				scope,
				key,
				revision: item.revision,
				updatedAt: item.updatedAt instanceof Date ? item.updatedAt.toISOString() : new Date(item.updatedAt).toISOString(),
			});
		}
	}
}
