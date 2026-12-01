/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { FanoutTimelineService } from '@/core/FanoutTimelineService.js';
import { IdService } from '@/core/IdService.js';

function makeService(initialIds: string[] = []) {
	const list = [...initialIds];
	const redis = {
		lindex: async (_key: string, index: number) => index === -1 ? list.at(-1) ?? null : list[index] ?? null,
		llen: async () => list.length,
		lpos: async (_key: string, id: string) => list.indexOf(id) === -1 ? null : list.indexOf(id),
		lrange: async () => [...list],
		pipeline: () => {
			const commands: (() => void)[] = [];
			const pipeline: any = {
				lpush: (_key: string, id: string) => {
					commands.push(() => list.unshift(id));
					return pipeline;
				},
				rpush: (_key: string, id: string) => {
					commands.push(() => list.push(id));
					return pipeline;
				},
				ltrim: (_key: string, start: number, stop: number) => {
					commands.push(() => {
						const trimmed = list.slice(start, stop + 1);
						list.splice(0, list.length, ...trimmed);
					});
					return pipeline;
				},
				exec: async () => {
					for (const command of commands) command();
					return [];
				},
			};
			return pipeline;
		},
	};
	const idService = new IdService({ id: 'aid' } as any);
	return {
		list,
		service: new FanoutTimelineService(redis as any, idService),
		idService,
	};
}

describe('FanoutTimelineService', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	test('pushImmediate appends a late old note when the timeline has capacity', async () => {
		vi.spyOn(Math, 'random').mockReturnValue(1);
		const { list, service, idService } = makeService();
		const tailId = idService.gen(Date.now() - 1000 * 60 * 5);
		const oldId = idService.gen(Date.now() - 1000 * 60 * 10);
		list.push(tailId);

		await expect(service.pushImmediate('relayTimeline:relay', oldId, 2)).resolves.toBe(true);
		expect(list).toEqual([tailId, oldId]);
	});

	test('pushImmediate drops a late old note when the timeline is full', async () => {
		vi.spyOn(Math, 'random').mockReturnValue(1);
		const { list, service, idService } = makeService();
		const tailId = idService.gen(Date.now() - 1000 * 60 * 5);
		const oldId = idService.gen(Date.now() - 1000 * 60 * 10);
		list.push(tailId);

		await expect(service.pushImmediate('relayTimeline:relay', oldId, 1)).resolves.toBe(false);
		expect(list).toEqual([tailId]);
	});
});
