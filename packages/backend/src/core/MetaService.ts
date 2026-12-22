/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import * as Redis from 'ioredis';
import { DI } from '@/di-symbols.js';
import { MiMeta } from '@/models/Meta.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { bindThis } from '@/decorators.js';
import type { GlobalEvents } from '@/core/GlobalEventService.js';
import { FeaturedService } from '@/core/FeaturedService.js';
import { llmUsageRetentionLockKey } from '@/core/LlmUsageService.js';
import { ensureServerOpenAIDestinationKey } from '@/misc/ensure-server-openai-destination-key.js';
import { providedClientExtensionsRevision } from '@/misc/provided-client-extensions.js';
import type { OnApplicationShutdown } from '@nestjs/common';

export class MetaUpdateConflictError extends Error {
	constructor(public readonly reason: 'llmUsageRetention' | 'providedClientExtensions' = 'llmUsageRetention') {
		super('server settings were changed concurrently');
		this.name = 'MetaUpdateConflictError';
	}
}

const providedClientExtensionsLockKey = 'providedClientExtensions';

function sameMetaValue(a: unknown, b: unknown): boolean {
	if (a instanceof Date || b instanceof Date) {
		return new Date(a as string | Date).getTime() === new Date(b as string | Date).getTime();
	}
	return Object.is(a, b);
}

@Injectable()
export class MetaService implements OnApplicationShutdown {
	private cache: MiMeta | undefined;
	private intervalId: NodeJS.Timeout;

	constructor(
		@Inject(DI.redisForSub)
		private redisForSub: Redis.Redis,

		@Inject(DI.db)
		private db: DataSource,

		private featuredService: FeaturedService,
		private globalEventService: GlobalEventService,
	) {
		//this.onMessage = this.onMessage.bind(this);

		if (process.env.NODE_ENV !== 'test') {
			this.intervalId = setInterval(() => {
				this.fetch(true).then(meta => {
					// fetch内でもセットしてるけど仕様変更の可能性もあるため一応
					this.cache = meta;
				});
			}, 1000 * 60 * 5);
		}

		this.redisForSub.on('message', this.onMessage);
	}

	@bindThis
	private async onMessage(_: string, data: string): Promise<void> {
		const obj = JSON.parse(data);

		if (obj.channel === 'internal') {
			const { type, body } = obj.message as GlobalEvents['internal']['payload'];
			switch (type) {
				case 'metaUpdated': {
					this.cache = { // TODO: このあたりのデシリアライズ処理は各modelファイル内に関数としてexportしたい
						...(body.after),
						llmUsageStartedAt: new Date(body.after.llmUsageStartedAt),
						rootUser: null, // joinなカラムは通常取ってこないので
					};
					break;
				}
				default:
					break;
			}
		}
	}

	@bindThis
	public async fetch(noCache = false): Promise<MiMeta> {
		if (!noCache && this.cache) return this.cache;

		return await this.db.transaction(async transactionalEntityManager => {
			// 過去のバグでレコードが複数出来てしまっている可能性があるので新しいIDを優先する
			const metas = await transactionalEntityManager.find(MiMeta, {
				order: {
					id: 'DESC',
				},
			});

			const meta = metas[0];

			if (meta) {
				const ensured = await ensureServerOpenAIDestinationKey(transactionalEntityManager, meta);
				this.cache = ensured;
				return ensured;
			} else {
				// metaが空のときfetchMetaが同時に呼ばれるとここが同時に呼ばれてしまうことがあるのでフェイルセーフなupsertを使う
				const saved = await transactionalEntityManager
					.upsert(
						MiMeta,
						{
							id: 'x',
						},
						['id'],
					)
					.then((x) => transactionalEntityManager.findOneByOrFail(MiMeta, x.identifiers[0]))
					.then((x) => ensureServerOpenAIDestinationKey(transactionalEntityManager, x));

				this.cache = saved;
				return saved;
			}
		});
	}

	@bindThis
	public async update(data: Partial<MiMeta>, expected?: Partial<MiMeta>, expectedProvidedClientExtensionsRevision?: string): Promise<MiMeta> {
		let before: MiMeta | undefined;

		const updated = await this.db.transaction(async transactionalEntityManager => {
			if (data.llmUsageRetentionMonths !== undefined || expected?.llmUsageRetentionMonths !== undefined) {
				await transactionalEntityManager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [llmUsageRetentionLockKey]);
			}
			if (expectedProvidedClientExtensionsRevision !== undefined) {
				await transactionalEntityManager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [providedClientExtensionsLockKey]);
			}

			const metas = await transactionalEntityManager.find(MiMeta, {
				order: {
					id: 'DESC',
				},
			});

			before = metas[0];

			if (expectedProvidedClientExtensionsRevision !== undefined) {
				const currentRevision = providedClientExtensionsRevision(before?.providedClientExtensions ?? []);
				if (currentRevision !== expectedProvidedClientExtensionsRevision) {
					throw new MetaUpdateConflictError('providedClientExtensions');
				}
			}

			if (before && expected) {
				for (const [key, value] of Object.entries(expected)) {
					if (!sameMetaValue(before[key as keyof MiMeta], value)) {
						throw new MetaUpdateConflictError();
					}
				}
			}

			if (before) {
				if (expected?.llmUsageRetentionMonths !== undefined) {
					// READ COMMITTED でも UPDATE は待機後の最新行へ条件を再評価するため、
					// この 1 文だけで期待値チェックと更新を atomic にできる。
					const result = await transactionalEntityManager.createQueryBuilder()
						.update(MiMeta)
						.set(data)
						.where('id = :id', { id: before.id })
						.andWhere('"llmUsageRetentionMonths" = :expectedRetentionMonths', { expectedRetentionMonths: expected.llmUsageRetentionMonths })
						.execute();
					if (result.affected === 0) {
						throw new MetaUpdateConflictError();
					}
				} else if (expected?.rootUserId !== undefined) {
					const query = transactionalEntityManager.createQueryBuilder()
						.update(MiMeta)
						.set(data)
						.where('id = :id', { id: before.id });
					if (expected.rootUserId == null) {
						query.andWhere('"rootUserId" IS NULL');
					} else {
						query.andWhere('"rootUserId" = :expectedRootUserId', { expectedRootUserId: expected.rootUserId });
					}
					const result = await query.execute();
					if (result.affected === 0) {
						throw new MetaUpdateConflictError();
					}
				} else {
					await transactionalEntityManager.update(MiMeta, before.id, data);
				}
			} else {
				await transactionalEntityManager.save(MiMeta, {
					...data,
					id: 'x',
				});
			}

			const afters = await transactionalEntityManager.find(MiMeta, {
				order: {
					id: 'DESC',
				},
			});

			return afters[0];
		});

		if (data.hiddenTags) {
			process.nextTick(() => {
				const hiddenTags = new Set<string>(data.hiddenTags);
				if (before) {
					for (const previousHiddenTag of before.hiddenTags) {
						hiddenTags.delete(previousHiddenTag);
					}
				}

				for (const hiddenTag of hiddenTags) {
					this.featuredService.removeHashtagsFromRanking(hiddenTag);
				}
			});
		}

		this.globalEventService.publishInternalEvent('metaUpdated', { before, after: updated });

		return updated;
	}

	@bindThis
	public dispose(): void {
		clearInterval(this.intervalId);
		this.redisForSub.off('message', this.onMessage);
	}

	@bindThis
	public onApplicationShutdown(signal?: string | undefined): void {
		this.dispose();
	}
}
