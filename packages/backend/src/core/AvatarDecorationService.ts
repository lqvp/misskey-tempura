/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import * as Redis from 'ioredis';
import type { AvatarDecorationsRepository, MiAvatarDecoration, MiUser } from '@/models/_.js';
import { IdService } from '@/core/IdService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { MemorySingleCache } from '@/misc/cache.js';
import type { GlobalEvents } from '@/core/GlobalEventService.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { SystemDriveFileService } from '@/core/SystemDriveFileService.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { fetchRemoteMisskeyAvatarDecorations } from '@/core/activitypub/remote-misskey-user.js';
import { isDuplicateKeyValueError } from '@/misc/is-duplicate-key-value-error.js';
import { MAX_REMOTE_AVATAR_DECORATIONS, sanitizeRemoteAvatarDecoration, sanitizeRemoteAvatarDecorationCatalogEntry, type SanitizedRemoteAvatarDecoration, type SanitizedRemoteAvatarDecorationCatalogEntry } from '@/misc/sanitize-remote-avatar-decoration.js';

const REMOTE_CATALOG_CACHE_TTL_MS = 1000 * 60 * 5;

/**
 * リモートユーザーから取り込んだデコレーションかどうか。
 */
export function isImportedAvatarDecoration(decoration: Pick<MiAvatarDecoration, 'isRemote'>): boolean {
	return decoration.isRemote;
}

function fallbackRemoteAvatarDecorationName(host: string, id: string): string {
	return `import_${host}_${id}`.slice(0, 256);
}

@Injectable()
export class AvatarDecorationService implements OnApplicationShutdown {
	public cache: MemorySingleCache<MiAvatarDecoration[]>;
	private remoteCatalogCache = new Map<string, { expiresAt: number; entries: SanitizedRemoteAvatarDecorationCatalogEntry[] | null }>();
	private remoteCatalogFetches = new Map<string, Promise<SanitizedRemoteAvatarDecorationCatalogEntry[] | null>>();

	constructor(
		@Inject(DI.redisForSub)
		private redisForSub: Redis.Redis,

		@Inject(DI.avatarDecorationsRepository)
		private avatarDecorationsRepository: AvatarDecorationsRepository,

		private idService: IdService,
		private moderationLogService: ModerationLogService,
		private globalEventService: GlobalEventService,
		private systemDriveFileService: SystemDriveFileService,
		private httpRequestService: HttpRequestService,
	) {
		this.cache = new MemorySingleCache<MiAvatarDecoration[]>(1000 * 60 * 30); // 30m

		this.redisForSub.on('message', this.onMessage);
	}

	@bindThis
	private async onMessage(_: string, data: string): Promise<void> {
		const obj = JSON.parse(data);

		if (obj.channel === 'internal') {
			const { type, body: _ } = obj.message as GlobalEvents['internal']['payload'];
			switch (type) {
				case 'avatarDecorationCreated':
				case 'avatarDecorationUpdated':
				case 'avatarDecorationDeleted': {
					this.cache.delete();
					break;
				}
				default:
					break;
			}
		}
	}

	@bindThis
	public async create(options: Partial<MiAvatarDecoration>, moderator?: MiUser): Promise<MiAvatarDecoration> {
		const created = await this.avatarDecorationsRepository.insertOne({
			id: this.idService.gen(),
			...options,
		});

		this.globalEventService.publishInternalEvent('avatarDecorationCreated', created);

		if (moderator) {
			this.moderationLogService.log(moderator, 'createAvatarDecoration', {
				avatarDecorationId: created.id,
				avatarDecoration: created,
			});
		}

		return created;
	}

	@bindThis
	public async update(id: MiAvatarDecoration['id'], params: Partial<MiAvatarDecoration>, moderator?: MiUser): Promise<void> {
		const avatarDecoration = await this.avatarDecorationsRepository.findOneByOrFail({ id });

		const date = new Date();
		const editsRemoteMetadata = (params.name !== undefined && params.name !== avatarDecoration.name) ||
			(params.description !== undefined && params.description !== avatarDecoration.description) ||
			(params.category !== undefined && (params.category ?? '') !== (avatarDecoration.category ?? ''));
		await this.avatarDecorationsRepository.update(avatarDecoration.id, {
			updatedAt: date,
			...(moderator != null && avatarDecoration.isRemote && editsRemoteMetadata ? { isRemoteMetadataPending: false } : {}),
			...params,
		});

		const updated = await this.avatarDecorationsRepository.findOneByOrFail({ id: avatarDecoration.id });
		this.globalEventService.publishInternalEvent('avatarDecorationUpdated', updated);

		if (moderator) {
			this.moderationLogService.log(moderator, 'updateAvatarDecoration', {
				avatarDecorationId: avatarDecoration.id,
				before: avatarDecoration,
				after: updated,
			});
		}
	}

	private isRemoteDecorationUrlAllowed(url: string, host: string): boolean {
		let decoHost: string | undefined;
		try {
			decoHost = new URL(url).host;
		} catch {
			return false;
		}
		return decoHost === host || decoHost.endsWith(`.${host}`);
	}

	private async fetchRemoteCatalogEntries(host: string, forceRefresh = false): Promise<SanitizedRemoteAvatarDecorationCatalogEntry[] | null> {
		if (!forceRefresh) {
			const cached = this.remoteCatalogCache.get(host);
			if (cached != null && cached.expiresAt > Date.now()) return cached.entries;
		}

		const inFlight = this.remoteCatalogFetches.get(host);
		if (inFlight != null) return inFlight;

		const promise = (async () => {
			const rawEntries = await fetchRemoteMisskeyAvatarDecorations(this.httpRequestService, host).catch(() => null);
			const entries = rawEntries == null
				? null
				: rawEntries
					.map(entry => sanitizeRemoteAvatarDecorationCatalogEntry(entry))
					.filter((entry): entry is SanitizedRemoteAvatarDecorationCatalogEntry => entry != null);
			const expiresAt = Date.now() + REMOTE_CATALOG_CACHE_TTL_MS;
			this.remoteCatalogCache.set(host, { expiresAt, entries });
			setTimeout(() => {
				if (this.remoteCatalogCache.get(host)?.expiresAt === expiresAt) {
					this.remoteCatalogCache.delete(host);
				}
			}, REMOTE_CATALOG_CACHE_TTL_MS).unref();
			return entries;
		})();

		this.remoteCatalogFetches.set(host, promise);
		try {
			return await promise;
		} finally {
			if (this.remoteCatalogFetches.get(host) === promise) {
				this.remoteCatalogFetches.delete(host);
			}
		}
	}

	private async fetchRemoteCatalogMap(host: string, forceRefresh = false): Promise<Map<string, SanitizedRemoteAvatarDecorationCatalogEntry>> {
		const entries = await this.fetchRemoteCatalogEntries(host, forceRefresh);
		const catalog = new Map<string, SanitizedRemoteAvatarDecorationCatalogEntry>();
		for (const entry of entries ?? []) {
			if (!catalog.has(entry.id)) catalog.set(entry.id, entry);
		}
		return catalog;
	}

	private remoteMetadataUpdates(metadata: SanitizedRemoteAvatarDecorationCatalogEntry, fallbackHost: string): Partial<MiAvatarDecoration> {
		return {
			name: metadata.name,
			description: metadata.description,
			category: metadata.category,
			host: metadata.host ?? fallbackHost,
			isRemote: true,
			isRemoteMetadataPending: false,
		};
	}

	private async updateRemoteMetadataIfPending(id: MiAvatarDecoration['id'], host: string, metadata: SanitizedRemoteAvatarDecorationCatalogEntry): Promise<MiAvatarDecoration | null> {
		const result = await this.avatarDecorationsRepository.update({
			id,
			host,
			isRemoteMetadataPending: true,
		}, {
			updatedAt: new Date(),
			...this.remoteMetadataUpdates(metadata, host),
		});
		if ((result.affected ?? 0) === 0) return null;

		const updated = await this.avatarDecorationsRepository.findOneBy({ id });
		if (updated != null) {
			this.globalEventService.publishInternalEvent('avatarDecorationUpdated', updated);
		}
		return updated;
	}

	@bindThis
	public async resolveRemoteAvatarDecorations(host: string, avatarDecorations: unknown): Promise<MiUser['avatarDecorations'] | null> {
		if (!Array.isArray(avatarDecorations)) return null;

		const sanitizedDecorations: SanitizedRemoteAvatarDecoration[] = [];
		for (const raw of avatarDecorations.slice(0, MAX_REMOTE_AVATAR_DECORATIONS)) {
			const sanitized = sanitizeRemoteAvatarDecoration(raw);
			if (sanitized != null) sanitizedDecorations.push(sanitized);
		}

		const localById = new Map((await this.getAll()).map(decoration => [decoration.id, decoration]));
		const needsCatalog = sanitizedDecorations.some(({ url, decoration }) => {
			const existing = localById.get(decoration.id);
			if (existing == null) return true;
			return existing.host === host && existing.isRemoteMetadataPending && existing.url === url;
		});
		let catalog = needsCatalog ? await this.fetchRemoteCatalogMap(host) : new Map<string, SanitizedRemoteAvatarDecorationCatalogEntry>();
		const hasUnverifiedExternalDecoration = sanitizedDecorations.some(({ url, decoration }) => {
			if (localById.has(decoration.id)) return false;
			if (this.isRemoteDecorationUrlAllowed(url, host)) return false;
			return catalog.get(decoration.id)?.url !== url;
		});
		if (hasUnverifiedExternalDecoration) {
			catalog = await this.fetchRemoteCatalogMap(host, true);
		}

		const collected: MiUser['avatarDecorations'] = [];
		for (const { url, decoration } of sanitizedDecorations) {
			const existing = localById.get(decoration.id);
			if (existing != null) {
				if (existing.url !== url) continue;

				if (existing.host === host && existing.isRemoteMetadataPending) {
					const metadata = catalog.get(decoration.id);
					if (metadata != null) {
						const updated = await this.updateRemoteMetadataIfPending(decoration.id, existing.host, metadata);
						if (updated != null) {
							localById.set(decoration.id, updated);
						}
					}
				}

				collected.push(decoration);
				continue;
			}

			const metadata = catalog.get(decoration.id);
			const isUrlVerified = this.isRemoteDecorationUrlAllowed(url, host) || metadata?.url === url;
			if (!isUrlVerified) continue;

			try {
				const created = await this.create({
					id: decoration.id,
					updatedAt: null,
					url,
					name: metadata?.name ?? fallbackRemoteAvatarDecorationName(host, decoration.id),
					description: metadata?.description ?? `Imported from ${host}`,
					category: metadata?.category ?? null,
					host: metadata?.host ?? host,
					isRemote: true,
					isRemoteMetadataPending: metadata == null,
				});
				localById.set(decoration.id, created);
				collected.push(decoration);
			} catch (err) {
				if (!isDuplicateKeyValueError(err)) throw err;

				const concurrentlyCreated = await this.avatarDecorationsRepository.findOneBy({ id: decoration.id });
				if (concurrentlyCreated != null && concurrentlyCreated.url === url) {
					localById.set(decoration.id, concurrentlyCreated);
					collected.push(decoration);
				}
			}
		}

		return collected;
	}

	@bindThis
	public async listPendingRemoteAvatarDecorations(): Promise<MiAvatarDecoration[]> {
		const decorations = await this.avatarDecorationsRepository.findBy({ isRemoteMetadataPending: true });
		return decorations.filter(decoration => decoration.host != null);
	}

	@bindThis
	public async syncRemoteAvatarDecorationMetadata(host: string, decorations: MiAvatarDecoration[]): Promise<number> {
		const catalog = await this.fetchRemoteCatalogMap(host);
		let updated = 0;

		for (const decoration of decorations) {
			if (decoration.host == null || decoration.host !== host || !decoration.isRemoteMetadataPending) continue;
			const metadata = catalog.get(decoration.id);
			if (metadata == null) continue;

			if (await this.updateRemoteMetadataIfPending(decoration.id, decoration.host, metadata) != null) {
				updated++;
			}
		}

		return updated;
	}

	@bindThis
	public async delete(id: MiAvatarDecoration['id'], moderator?: MiUser): Promise<void> {
		const avatarDecoration = await this.avatarDecorationsRepository.findOneByOrFail({ id });

		await this.avatarDecorationsRepository.delete({ id: avatarDecoration.id });
		await this.systemDriveFileService.deleteUnreferencedSystemFilesByUrls([avatarDecoration.url]);
		this.globalEventService.publishInternalEvent('avatarDecorationDeleted', avatarDecoration);

		if (moderator) {
			this.moderationLogService.log(moderator, 'deleteAvatarDecoration', {
				avatarDecorationId: avatarDecoration.id,
				avatarDecoration: avatarDecoration,
			});
		}
	}

	@bindThis
	public async getAll(noCache = false): Promise<MiAvatarDecoration[]> {
		if (noCache) {
			this.cache.delete();
		}
		return this.cache.fetch(() => this.avatarDecorationsRepository.find());
	}

	@bindThis
	public dispose(): void {
		this.redisForSub.off('message', this.onMessage);
	}

	@bindThis
	public onApplicationShutdown(signal?: string | undefined): void {
		this.dispose();
	}
}
