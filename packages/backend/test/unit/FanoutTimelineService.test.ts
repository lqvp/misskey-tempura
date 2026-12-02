/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import * as Redis from 'ioredis';
import { FanoutTimelineService } from '@/core/FanoutTimelineService.js';
import { IdService } from '@/core/IdService.js';
import { loadConfig } from '@/config.js';

function compareIdsDesc(a: string, b: string): number {
	return a === b ? 0 : a > b ? -1 : 1;
}

function makeService() {
	const zset = new Map<string, number>();
	const ascendingEntries = () => [...zset.entries()].sort(([aId, aScore], [bId, bScore]) =>
		aScore === bScore ? (aId === bId ? 0 : aId < bId ? -1 : 1) : aScore - bScore);
	const descendingIds = () => [...zset.entries()].sort(([aId, aScore], [bId, bScore]) =>
		aScore === bScore ? compareIdsDesc(aId, bId) : bScore - aScore).map(([id]) => id);
	const redis = {
		eval: async (_script: string, _keyCount: number, _key: string, score: string, id: string, maxlen: string) => {
			if (zset.has(id)) return 0;
			zset.set(id, Number(score));
			const max = Number(maxlen);
			const entries = ascendingEntries();
			for (const [oldId] of entries.slice(0, Math.max(0, entries.length - max))) {
				zset.delete(oldId);
			}
			return zset.has(id) ? 1 : 0;
		},
		zscore: async (_key: string, id: string) => zset.get(id)?.toString() ?? null,
		zrevrange: async () => descendingIds(),
		zrem: async (_key: string, id: string) => zset.delete(id) ? 1 : 0,
		del: async () => zset.size,
		lpos: async () => null,
		lrange: async () => [],
		pipeline: () => {
			const commands: [string, string[]][] = [];
			const pipeline: any = {
				zrevrange: (key: string, start: number, stop: number) => {
					commands.push(['zrevrange', [key, String(start), String(stop)]]);
					return pipeline;
				},
				lrange: (key: string, start: number, stop: number) => {
					commands.push(['lrange', [key, String(start), String(stop)]]);
					return pipeline;
				},
				exec: async () => commands.map(([command]) => [null, command === 'zrevrange' ? descendingIds() : []]),
			};
			return pipeline;
		},
	};
	const idService = new IdService({ id: 'aid' } as any);
	return {
		zset,
		service: new FanoutTimelineService(redis as any, idService),
		idService,
	};
}

describe('FanoutTimelineService', () => {
	test('pushRelayImmediate stores a late old note when the timeline has capacity', async () => {
		const { service, idService } = makeService();
		const tailId = idService.gen(Date.now() - 1000 * 60 * 5);
		const oldId = idService.gen(Date.now() - 1000 * 60 * 10);

		await expect(service.pushRelayImmediate('relayTimeline:relay', tailId, 2)).resolves.toBe(true);
		await expect(service.pushRelayImmediate('relayTimeline:relay', oldId, 2)).resolves.toBe(true);
		await expect(service.get('relayTimeline:relay')).resolves.toEqual([tailId, oldId]);
	});

	test('pushRelayImmediate drops a late old note when the timeline is full', async () => {
		const { service, idService } = makeService();
		const tailId = idService.gen(Date.now() - 1000 * 60 * 5);
		const oldId = idService.gen(Date.now() - 1000 * 60 * 10);

		await expect(service.pushRelayImmediate('relayTimeline:relay', tailId, 1)).resolves.toBe(true);
		await expect(service.pushRelayImmediate('relayTimeline:relay', oldId, 1)).resolves.toBe(false);
		await expect(service.get('relayTimeline:relay')).resolves.toEqual([tailId]);
	});

	test('pushRelayImmediate keeps the newest notes when delayed deliveries arrive out of order', async () => {
		const { service, idService } = makeService();
		const now = Date.now() - 1000 * 60 * 10;
		const newest = idService.gen(now + 1000 * 60 * 3);
		const middle = idService.gen(now + 1000 * 60 * 2);
		const delayedMiddle = idService.gen(now + 1000 * 60);
		const oldest = idService.gen(now);

		await expect(service.pushRelayImmediate('relayTimeline:relay', middle, 2)).resolves.toBe(true);
		await expect(service.pushRelayImmediate('relayTimeline:relay', oldest, 2)).resolves.toBe(true);
		await expect(service.pushRelayImmediate('relayTimeline:relay', delayedMiddle, 2)).resolves.toBe(true);
		await expect(service.pushRelayImmediate('relayTimeline:relay', newest, 2)).resolves.toBe(true);

		await expect(service.get('relayTimeline:relay')).resolves.toEqual([newest, middle]);
	});

	test('pushRelayImmediate rejects a duplicate delivery', async () => {
		const { service, idService } = makeService();
		const id = idService.gen();

		await expect(service.pushRelayImmediate('relayTimeline:relay', id, 2)).resolves.toBe(true);
		await expect(service.pushRelayImmediate('relayTimeline:relay', id, 2)).resolves.toBe(false);
		await expect(service.exists('relayTimeline:relay', id)).resolves.toBe(true);
	});

	test('pushRelayImmediate trims delayed deliveries in real Redis', async () => {
		const config = loadConfig();
		const redis = new Redis.Redis(config.redisForTimelines);
		const idService = new IdService(config);
		const service = new FanoutTimelineService(redis, idService);
		const timeline = `relayTimeline:test-${randomUUID()}` as const;
		const base = Date.now() - 1000 * 60 * 10;
		const oldest = idService.gen(base);
		const middle = idService.gen(base + 1000 * 60);
		const newest = idService.gen(base + 1000 * 60 * 2);

		try {
			await expect(service.pushRelayImmediate(timeline, oldest, 2)).resolves.toBe(true);
			await expect(service.pushRelayImmediate(timeline, middle, 2)).resolves.toBe(true);
			await expect(service.pushRelayImmediate(timeline, newest, 2)).resolves.toBe(true);
			await expect(service.pushRelayImmediate(timeline, oldest, 2)).resolves.toBe(false);
			await expect(service.pushRelayImmediate(timeline, newest, 2)).resolves.toBe(false);

			await expect(service.get(timeline)).resolves.toEqual([newest, middle]);
			expect(await redis.zcard(`zset:${timeline}`)).toBe(2);
		} finally {
			try {
				await redis.del(`zset:${timeline}`);
			} finally {
				redis.disconnect();
			}
		}
	});
});
