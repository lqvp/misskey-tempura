/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { NotificationService } from '@/core/NotificationService.js';
import type { MiNotification } from '@/models/Notification.js';

function notification(id: string, notifierId: string): MiNotification {
	return {
		id,
		createdAt: new Date().toISOString(),
		type: 'follow',
		notifierId,
	} as unknown as MiNotification;
}

describe('NotificationService', () => {
	test('getNotifications filters invalid notifiers before filling the requested page', async () => {
		const stream: [string, MiNotification][] = [
			['40-0', notification('n4', 'blocked')],
			['30-0', notification('n3', 'blocked')],
			['20-0', notification('n2', 'allowed')],
			['10-0', notification('n1', 'allowed')],
		];
		const xrevrange = vi.fn(async (_key: string, end: string, _start: string, _countToken: string, count: number) => {
			const exclusiveEnd = end.startsWith('(') ? end.slice(1) : null;
			const range = exclusiveEnd == null ? stream : stream.filter(([id]) => id < exclusiveEnd);
			return range.slice(0, count).map(([id, value]) => [id, ['data', JSON.stringify(value)]]);
		});
		const service: any = Object.assign(Object.create(NotificationService.prototype), {
			redisClient: { xrevrange },
			notificationEntityService: {
				filterValidNotifier: async (notifications: MiNotification[]) => notifications.filter(x => !('notifierId' in x) || x.notifierId !== 'blocked'),
			},
		});

		const result = await service.getNotifications('me', { limit: 2 });

		expect(result.map((x: MiNotification) => x.id)).toEqual(['n2', 'n1']);
		expect(xrevrange).toHaveBeenCalledTimes(2);
		expect(xrevrange).toHaveBeenNthCalledWith(2, 'notificationTimeline:me', '(30-0', '-', 'COUNT', 2);
	});

	function makeQueryBuilder(rows: { id: string; type: string; data: MiNotification }[]) {
		const state = { cursorOp: null as null | { op: 'gt' | 'lt'; value: string }, types: null as null | string[], excludeTypes: null as null | string[], order: 'DESC' as 'ASC' | 'DESC' };
		const builder: any = {
			where: () => builder,
			andWhere: (cond: string, params: any) => {
				if (cond === 'record.id > :cursor') state.cursorOp = { op: 'gt', value: params.cursor };
				if (cond === 'record.id < :cursor') state.cursorOp = { op: 'lt', value: params.cursor };
				if (cond === 'record.id > :sinceId') state.cursorOp = { op: 'gt', value: params.sinceId };
				if (cond === 'record.type IN (:...includeTypes)') state.types = params.includeTypes;
				if (cond === 'record.type NOT IN (:...excludeTypes)') state.excludeTypes = params.excludeTypes;
				return builder;
			},
			orderBy: (_col: string, dir: 'ASC' | 'DESC') => { state.order = dir; return builder; },
			limit: () => builder,
			getMany: async () => {
				let out = rows;
				if (state.cursorOp) {
					out = out.filter(r => state.cursorOp!.op === 'gt' ? r.id > state.cursorOp!.value : r.id < state.cursorOp!.value);
				}
				if (state.types) out = out.filter(r => state.types!.includes(r.type));
				if (state.excludeTypes) out = out.filter(r => !state.excludeTypes!.includes(r.type));
				out = [...out].sort((a, b) => state.order === 'ASC' ? (a.id < b.id ? -1 : 1) : (a.id < b.id ? 1 : -1));
				return out;
			},
		};
		return builder;
	}

	function makeService({ stream, rows, persist }: {
		stream: [string, MiNotification][],
		rows: { id: string; type: string; data: MiNotification }[],
		persist: boolean,
	}) {
		const xrevrange = vi.fn(async (_key: string, end: string, _start: string, _countToken: string, count: number) => {
			const exclusiveEnd = end.startsWith('(') ? end.slice(1) : null;
			const range = exclusiveEnd == null ? stream : stream.filter(([id]) => id < exclusiveEnd);
			return range.slice(0, count).map(([id, value]) => [id, ['data', JSON.stringify(value)]]);
		});
		const xrange = vi.fn(async (_key: string, start: string, _end: string, _countToken: string, count: number) => {
			const exclusiveStart = start.startsWith('(') ? start.slice(1) : null;
			const range = exclusiveStart == null ? stream : stream.filter(([id]) => id > exclusiveStart);
			return range.slice(0, count).map(([id, value]) => [id, ['data', JSON.stringify(value)]]);
		});
		const createQueryBuilder = vi.fn(() => makeQueryBuilder(rows));
		const service: any = Object.assign(Object.create(NotificationService.prototype), {
			redisClient: { xrevrange, xrange },
			notificationEntityService: {
				filterValidNotifier: async (notifications: MiNotification[]) => notifications.filter(x => !('notifierId' in x) || x.notifierId !== 'blocked'),
			},
			notificationRecordsRepository: { createQueryBuilder },
			config: { notificationsPersistToDb: undefined, perUserNotificationsMaxCount: 500 },
			metaService: { fetch: async () => ({ persistNotificationsToDb: persist }) },
			idService: {
				parseFull: (id: string) => ({ date: 0, additional: BigInt(0) }),
			},
		});
		return { service, createQueryBuilder };
	}

	function rowOf(n: MiNotification): { id: string; type: string; data: MiNotification } {
		return { id: n.id, type: n.type, data: n };
	}

	test('getNotifications continues backward pagination from persisted records when enabled', async () => {
		const { service } = makeService({
			stream: [
				['2-0', notification('n2', 'allowed')],
			],
			rows: [rowOf(notification('n2', 'allowed')), rowOf(notification('n1', 'allowed'))],
			persist: true,
		});

		const result = await service.getNotifications('me', { limit: 3 });

		expect(result.map((x: MiNotification) => x.id)).toEqual(['n2', 'n1']);
	});

	test('getNotifications does not read persisted records when disabled', async () => {
		const { service, createQueryBuilder } = makeService({
			stream: [
				['1-0', notification('n1', 'allowed')],
			],
			rows: [rowOf(notification('n1', 'allowed'))],
			persist: false,
		});

		const result = await service.getNotifications('me', { limit: 5 });

		expect(result.map((x: MiNotification) => x.id)).toEqual(['n1']);
		expect(createQueryBuilder).not.toHaveBeenCalled();
	});

	test('getNotifications falls back to persisted records for forward pagination when redis is empty', async () => {
		const { service } = makeService({
			stream: [],
			rows: [rowOf(notification('n1', 'allowed')), rowOf(notification('n2', 'allowed'))],
			persist: true,
		});

		// sinceId のみ: 新しい方向。境界は文字列比較なので 'a' より後ろの id が対象になる。
		// DB 側の rows がそのまま昇順で返ることを確認する
		const result = await service.getNotifications('me', { limit: 5, sinceId: 'a' });

		expect(result.map((x: MiNotification) => x.id)).toEqual(['n1', 'n2']);
	});
});
