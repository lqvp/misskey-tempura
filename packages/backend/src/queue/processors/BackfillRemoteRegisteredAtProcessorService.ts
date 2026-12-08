/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { setTimeout as sleep } from 'node:timers/promises';
import { Inject, Injectable } from '@nestjs/common';
import type { OnApplicationBootstrap } from '@nestjs/common';
import promiseLimit from 'promise-limit';
import { IsNull, type UpdateResult } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { UsersRepository } from '@/models/_.js';
import type { MiRemoteUser } from '@/models/User.js';
import type Logger from '@/logger.js';
import { bindThis } from '@/decorators.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { QueueService } from '@/core/QueueService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { ApResolverService, type Resolver } from '@/core/activitypub/ApResolverService.js';
import { extractMisskeyUserIdFromUri, isObjectRecord, parsePastDate } from '@/core/activitypub/models/ApPersonService.js';
import { QueueLoggerService } from '../QueueLoggerService.js';

const SCAN_BATCH_SIZE = 1000;
const API_BATCH_SIZE = 100;
const HOST_CONCURRENCY = 8;
const REQUEST_INTERVAL_MS = 100;
const ACTOR_FETCHES_PER_RESOLVER = 200;

function isMaxSizeError(err: unknown): boolean {
	return typeof err === 'object' && err !== null && 'type' in err && err.type === 'max-size';
}

@Injectable()
export class BackfillRemoteRegisteredAtProcessorService implements OnApplicationBootstrap {
	private logger: Logger;

	constructor(
		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		private httpRequestService: HttpRequestService,
		private queueService: QueueService,
		private queueLoggerService: QueueLoggerService,
		private apResolverService: ApResolverService,
		private utilityService: UtilityService,
	) {
		this.logger = this.queueLoggerService.logger.createSubLogger('backfill-remote-registered-at');
	}

	@bindThis
	public async onApplicationBootstrap(): Promise<void> {
		try {
			await this.queueService.backfillQueue.add('backfillRemoteRegisteredAt', {}, {
				jobId: 'backfillRemoteRegisteredAt-v1',
				attempts: 3,
				removeOnComplete: false,
				removeOnFail: false,
			});
		} catch (err) {
			this.logger.warn(`failed to enqueue remote registeredAt backfill: ${err}`);
		}
	}

	@bindThis
	public async process(): Promise<void> {
		let cursor: string | null = null;
		let scanned = 0;
		let updated = 0;

		while (true) {
			const query = this.usersRepository.createQueryBuilder('user')
				.where('user.host IS NOT NULL')
				.andWhere('user.registeredAt IS NULL')
				.andWhere('user.uri IS NOT NULL')
				.orderBy('user.id', 'ASC')
				.take(SCAN_BATCH_SIZE);

			if (cursor != null) {
				query.andWhere('user.id > :cursor', { cursor });
			}

			const users = await query.getMany() as MiRemoteUser[];
			if (users.length === 0) break;

			scanned += users.length;
			updated += await this.backfillBatch(users);
			cursor = users[users.length - 1].id;
		}

		this.logger.succ(`remote registeredAt backfill finished: scanned=${scanned}, updated=${updated}`);
	}

	private async backfillBatch(users: MiRemoteUser[]): Promise<number> {
		const usersByHost = new Map<string, MiRemoteUser[]>();
		for (const user of users) {
			const hostUsers = usersByHost.get(user.host) ?? [];
			hostUsers.push(user);
			usersByHost.set(user.host, hostUsers);
		}

		const limit = promiseLimit<number>(HOST_CONCURRENCY);
		const hostEntries = [...usersByHost.entries()]
			.filter(([host]) => this.utilityService.isFederationAllowedHost(host));
		const results = await Promise.all(hostEntries.map(([host, hostUsers]) => limit(() => {
			return this.backfillHost(host, hostUsers);
		})));
		return results.reduce((total, count) => total + count, 0);
	}

	private async backfillHost(host: string, users: MiRemoteUser[]): Promise<number> {
		const usersByRemoteId = new Map<string, MiRemoteUser[]>();
		for (const user of users) {
			const remoteUserId = extractMisskeyUserIdFromUri(user.uri);
			if (remoteUserId != null) {
				const remoteIdUsers = usersByRemoteId.get(remoteUserId) ?? [];
				remoteIdUsers.push(user);
				usersByRemoteId.set(remoteUserId, remoteIdUsers);
			}
		}

		let updated = 0;
		const backfilledUserIds = new Set<string>();
		const remoteUserIds = [...usersByRemoteId.keys()];
		let hostReachable = remoteUserIds.length === 0;
		for (let i = 0; i < remoteUserIds.length; i += API_BATCH_SIZE) {
			const remoteUserIdChunk = remoteUserIds.slice(i, i + API_BATCH_SIZE);
			const fetchResult = await this.fetchRemoteUsers(host, remoteUserIdChunk);
			if (!fetchResult.reachable) break;
			hostReachable = true;

			if (fetchResult.sizeExceeded && remoteUserIdChunk.length > 1) {
				let needsInterval = false;
				for (const remoteUserId of remoteUserIdChunk) {
					if (needsInterval) {
						await sleep(REQUEST_INTERVAL_MS);
					}
					needsInterval = true;

					const individualResult = await this.fetchRemoteUsers(host, [remoteUserId]);
					if (!individualResult.reachable) break;
					updated += await this.applyRemoteUsers(individualResult.users, usersByRemoteId, backfilledUserIds);
				}
			} else {
				updated += await this.applyRemoteUsers(fetchResult.users, usersByRemoteId, backfilledUserIds);
			}

			if (i + API_BATCH_SIZE < remoteUserIds.length) {
				await sleep(REQUEST_INTERVAL_MS);
			}
		}

		const actorFallbackUsers = hostReachable
			? [...new Map(users.map(user => [user.id, user])).values()]
				.filter(user => !backfilledUserIds.has(user.id))
			: [];
		if (actorFallbackUsers.length > 0) {
			let resolver: Resolver | null = null;
			let needsInterval = false;
			for (const [index, user] of actorFallbackUsers.entries()) {
				if (needsInterval) {
					await sleep(REQUEST_INTERVAL_MS);
				}
				needsInterval = true;

				if (resolver == null || index % ACTOR_FETCHES_PER_RESOLVER === 0) {
					resolver = await this.apResolverService.createResolver();
				}

				const registeredAt = await this.fetchActorPublishedAt(user.uri, resolver);
				if (registeredAt == null) continue;

				const result = await this.updateRegisteredAtIfNull(user.id, registeredAt);
				updated += result.affected ?? 0;
			}
		}

		return updated;
	}

	private async applyRemoteUsers(remoteUsers: unknown, usersByRemoteId: Map<string, MiRemoteUser[]>, backfilledUserIds: Set<string>): Promise<number> {
		if (!Array.isArray(remoteUsers)) return 0;

		let updated = 0;
		for (const remoteUser of remoteUsers) {
			if (!isObjectRecord(remoteUser) || typeof remoteUser.id !== 'string') continue;

			const registeredAt = parsePastDate(remoteUser.createdAt);
			if (registeredAt == null) continue;

			for (const user of usersByRemoteId.get(remoteUser.id) ?? []) {
				if (remoteUser.username !== user.username) continue;

				backfilledUserIds.add(user.id);
				const result = await this.updateRegisteredAtIfNull(user.id, registeredAt);
				updated += result.affected ?? 0;
			}
		}
		return updated;
	}

	private async updateRegisteredAtIfNull(userId: string, registeredAt: Date): Promise<UpdateResult> {
		return await this.usersRepository.update({ id: userId, registeredAt: IsNull() }, { registeredAt });
	}

	private async fetchActorPublishedAt(uri: string, resolver: Resolver): Promise<Date | null> {
		try {
			const actor: unknown = await resolver.resolve(uri);
			if (!isObjectRecord(actor) || actor.id !== uri) return null;
			return parsePastDate(actor.published);
		} catch {
			return null;
		}
	}

	private async fetchRemoteUsers(host: string, remoteUserIds: string[]): Promise<{ reachable: boolean; users: unknown; sizeExceeded: boolean }> {
		try {
			const res = await this.httpRequestService.send(`https://${host}/api/users/show`, {
				method: 'POST',
				headers: {
					Accept: 'application/json',
					'Content-Type': 'application/json',
				},
				body: JSON.stringify({ userIds: remoteUserIds }),
				timeout: 10000,
				size: 1024 * 1024,
			}, {
				throwErrorWhenResponseNotOk: false,
			});

			if (!res.ok) {
				await res.text().catch(() => '');
				return { reachable: true, users: null, sizeExceeded: false };
			}

			try {
				return { reachable: true, users: await res.json(), sizeExceeded: false };
			} catch (err) {
				return { reachable: true, users: null, sizeExceeded: isMaxSizeError(err) };
			}
		} catch {
			return { reachable: false, users: null, sizeExceeded: false };
		}
	}
}
