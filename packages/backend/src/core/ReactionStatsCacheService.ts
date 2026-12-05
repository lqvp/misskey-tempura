/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import * as Redis from 'ioredis';
import { RedisKVCache } from '@/misc/cache.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import type { NoteReactionsRepository } from '@/models/_.js';

export type ReactionStatItem = {
	rank: number;
	reaction: string;
	count: number;
	percentage: number;
};

export type ReactionStatsSnapshot = {
	generatedAt: string;
	totalCount: number;
	uniqueCount: number;
	items: ReactionStatItem[];
};

@Injectable()
export class ReactionStatsCacheService implements OnApplicationShutdown {
	public cache: RedisKVCache<ReactionStatsSnapshot>;

	constructor(
		@Inject(DI.redis)
		private redisClient: Redis.Redis,
		@Inject(DI.noteReactionsRepository)
		private noteReactionsRepository: NoteReactionsRepository,
	) {
		this.cache = new RedisKVCache<ReactionStatsSnapshot>(this.redisClient, 'reactionStatsV2', {
			lifetime: 1000 * 60 * 60, // 1h
			memoryCacheLifetime: 1000 * 60 * 5, // 5m
			fetcher: this.fetcher,
			toRedisConverter: (value) => JSON.stringify(value),
			fromRedisConverter: (value) => JSON.parse(value),
		});
	}

	@bindThis
	private async fetcher(key: string): Promise<ReactionStatsSnapshot> {
		const [type, id] = key.split(':');
		const userId = type === 'user' && id ? id : null;

		const normalizedReaction = `CASE
			WHEN nr.reaction ~ '^:[^:@]+(@[^:]*)?:$' THEN ':' || substring(nr.reaction from '^:([^:@]+)') || ':'
			ELSE nr.reaction
		END`;

		const itemsQuery = this.noteReactionsRepository.createQueryBuilder('nr')
			.select('MIN(nr.reaction)', 'reaction')
			.addSelect('COUNT(nr.id)', 'count')
			.addSelect('SUM(COUNT(nr.id)) OVER ()', 'totalCount')
			.addSelect('COUNT(*) OVER ()', 'uniqueCount')
			.groupBy(normalizedReaction)
			.orderBy('count', 'DESC')
			.addOrderBy(normalizedReaction, 'ASC');

		if (userId != null) {
			itemsQuery.where('nr.userId = :userId', { userId });
		} else {
			itemsQuery
				.innerJoin('nr.note', 'note')
				.where('note.visibility IN (:...siteVisibilities)', {
					siteVisibilities: ['public', 'public_non_ltl', 'home'],
				});
		}

		// Offset pagination slices this snapshot, so keep every grouped reaction type rather than only the first page.
		const itemRows = await itemsQuery.getRawMany();

		const totalCount = Number(itemRows[0]?.totalCount ?? 0);
		const uniqueCount = Number(itemRows[0]?.uniqueCount ?? 0);

		return {
			generatedAt: new Date().toISOString(),
			totalCount,
			uniqueCount,
			items: itemRows.map((row, index) => {
				const count = Number(row.count);
				return {
					rank: index + 1,
					reaction: row.reaction,
					count,
					percentage: totalCount === 0 ? 0 : Math.round((count / totalCount) * 1000) / 10,
				};
			}),
		};
	}

	@bindThis
	public async fetchUser(userId: string): Promise<ReactionStatsSnapshot> {
		return await this.cache.fetch(`user:${userId}`);
	}

	@bindThis
	public async fetchSite(): Promise<ReactionStatsSnapshot> {
		return await this.cache.fetch('site');
	}

	@bindThis
	public dispose(): void {
		this.cache.dispose();
	}

	@bindThis
	public onApplicationShutdown(): void {
		this.dispose();
	}
}
