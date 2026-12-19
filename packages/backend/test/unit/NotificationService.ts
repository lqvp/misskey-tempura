/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { NotificationService } from '@/core/NotificationService.js';
import type { MiNotification } from '@/models/Notification.js';
import { MiNotificationFlush } from '@/models/NotificationFlush.js';

function notification(id: string, notifierId: string): MiNotification {
	return {
		id,
		createdAt: new Date().toISOString(),
		type: 'follow',
		notifierId,
	} as unknown as MiNotification;
}

function rowOf(n: MiNotification): { id: string; type: string; data: MiNotification } {
	return { id: n.id, type: n.type, data: n };
}

function makeRedis(stream: [string, MiNotification][]) {
	const xrevrange = vi.fn(async (_key: string, end: string, _start: string, countToken?: string, count?: number) => {
		// backfill 用の全件取得 (count 無し)
		if (countToken == null) {
			return stream.map(([id, value]) => [id, ['data', JSON.stringify(value)]]);
		}
		const exclusiveEnd = end.startsWith('(') ? end.slice(1) : null;
		const range = exclusiveEnd == null ? stream : stream.filter(([id]) => id < exclusiveEnd);
		return range.slice(0, count).map(([id, value]) => [id, ['data', JSON.stringify(value)]]);
	});
	const xrange = vi.fn(async (_key: string, start: string, _end: string, _countToken: string, count: number) => {
		const exclusiveStart = start.startsWith('(') ? start.slice(1) : null;
		const range = exclusiveStart == null ? stream : stream.filter(([id]) => id > exclusiveStart);
		return range.slice(0, count).map(([id, value]) => [id, ['data', JSON.stringify(value)]]);
	});
	const store = new Map<string, string>();
	return {
		xrevrange,
		xrange,
		get: vi.fn(async (key: string) => store.get(key) ?? null),
		set: vi.fn(async (key: string, value: string) => { store.set(key, value); return 'OK'; }),
		del: vi.fn(async (key: string) => { store.delete(key); return 1; }),
		_store: store,
	};
}

function makeQueryBuilder(rows: { id: string; type: string; data: MiNotification }[]) {
	const state = {
		gt: null as null | string,
		lt: null as null | string,
		types: null as null | string[],
		excludeTypes: null as null | string[],
		order: 'DESC' as 'ASC' | 'DESC',
	};
	const builder: any = {
		where: () => builder,
		andWhere: (cond: string, params: any) => {
			if (cond === 'record.id > :cursor') state.gt = params.cursor;
			if (cond === 'record.id < :cursor') state.lt = params.cursor;
			if (cond === 'record.id > :sinceId') state.gt = params.sinceId;
			if (cond === 'record.type IN (:...includeTypes)') state.types = params.includeTypes;
			if (cond === 'record.type NOT IN (:...excludeTypes)') state.excludeTypes = params.excludeTypes;
			return builder;
		},
		orderBy: (_col: string, dir: 'ASC' | 'DESC') => { state.order = dir; return builder; },
		limit: () => builder,
		getMany: async () => {
			let out = rows;
			if (state.gt != null) out = out.filter(r => r.id > state.gt!);
			if (state.lt != null) out = out.filter(r => r.id < state.lt!);
			if (state.types) out = out.filter(r => state.types!.includes(r.type));
			if (state.excludeTypes) out = out.filter(r => !state.excludeTypes!.includes(r.type));
			out = [...out].sort((a, b) => state.order === 'ASC' ? (a.id < b.id ? -1 : 1) : (a.id < b.id ? 1 : -1));
			return out;
		},
	};
	return builder;
}

function makeService({
	stream = [] as [string, MiNotification][],
	rows = [] as { id: string; type: string; data: MiNotification }[],
	persist = false,
	backfilled = false,
	flushedAt = null as number | null,
}) {
	const redisClient = makeRedis(stream);
	if (backfilled) redisClient._store.set('notificationTimelineBackfilled:me', '1');
	const insertedRowsHolder: { rows: any[] } = { rows: [] };
	const insertBuilder: any = {
		insertedRows: insertedRowsHolder.rows,
	};
	insertBuilder.insert = vi.fn(() => insertBuilder);
	insertBuilder.values = vi.fn((v: any[]) => {
		insertedRowsHolder.rows = v;
		insertBuilder.insertedRows = v;
		return insertBuilder;
	});
	insertBuilder.orIgnore = vi.fn(() => insertBuilder);
	insertBuilder.execute = vi.fn(async () => ({ inserted: insertedRowsHolder.rows.length }));
	const createQueryBuilder = vi.fn(() => {
		// insert 用か select 用かを呼び出し側で判断できないので、両方のインターフェースを持たせる
		const qb = makeQueryBuilder(rows);
		qb.insert = insertBuilder.insert;
		qb.values = insertBuilder.values;
		qb.orIgnore = insertBuilder.orIgnore;
		qb.execute = insertBuilder.execute;
		return qb;
	});
	const transactionalNotificationRecordsRepository = {
		createQueryBuilder,
		delete: vi.fn(async () => ({})),
	};
	const notificationFlushRepository = {
		findOneBy: vi.fn(async ({ userId: _userId }: { userId: string }) => flushedAt == null ? null : {
			userId: _userId,
			flushedAt: new Date(flushedAt),
		}),
		upsert: vi.fn(async (_value: { userId: string; flushedAt: Date }) => ({})),
	};
	const manager: any = {
		query: vi.fn(async () => []),
		getRepository: vi.fn((target: unknown) => target === MiNotificationFlush
			? notificationFlushRepository
			: transactionalNotificationRecordsRepository),
	};
	manager.transaction = vi.fn(async (callback: (transactionManager: typeof manager) => Promise<unknown>) => await callback(manager));
	const service: any = Object.assign(Object.create(NotificationService.prototype), {
		redisClient,
		notificationEntityService: {
			filterValidNotifier: async (notifications: MiNotification[]) => notifications.filter(x => !('notifierId' in x) || x.notifierId !== 'blocked'),
		},
		globalEventService: { publishMainStream: vi.fn() },
		notificationRecordsRepository: { createQueryBuilder, delete: vi.fn(async () => ({})), manager },
		config: { notificationsPersistToDb: undefined, perUserNotificationsMaxCount: 500 },
		metaService: { fetch: async () => ({ persistNotificationsToDb: persist }) },
		idService: {
			parseFull: (id: string) => ({ date: 0, additional: BigInt(0) }),
		},
	});
	return { service, redisClient, insertBuilder, createQueryBuilder, transactionalNotificationRecordsRepository, notificationFlushRepository, manager };
}

describe('NotificationService', () => {
	test('getNotifications filters invalid notifiers before filling the requested page (persist off)', async () => {
		const stream: [string, MiNotification][] = [
			['40-0', notification('n4', 'blocked')],
			['30-0', notification('n3', 'blocked')],
			['20-0', notification('n2', 'allowed')],
			['10-0', notification('n1', 'allowed')],
		];
		const { service, createQueryBuilder } = makeService({ stream, persist: false });

		const result = await service.getNotifications('me', { limit: 2 });

		expect(result.map((x: MiNotification) => x.id)).toEqual(['n2', 'n1']);
		expect(service.redisClient.xrevrange).toHaveBeenNthCalledWith(2, 'notificationTimeline:me', '(30-0', '-', 'COUNT', 2);
		// 無効時は DB を読まない
		expect(createQueryBuilder).not.toHaveBeenCalled();
	});

	test('getNotifications reads from db only when persist enabled', async () => {
		const { service, redisClient } = makeService({
			rows: [rowOf(notification('n2', 'allowed')), rowOf(notification('n1', 'allowed'))],
			persist: true,
			backfilled: true,
		});

		const result = await service.getNotifications('me', { limit: 3 });

		expect(result.map((x: MiNotification) => x.id)).toEqual(['n2', 'n1']);
		// backfill 済みなので Redis の stream は読まない
		expect(redisClient.xrevrange).not.toHaveBeenCalled();
	});

	test('getNotifications backfills redis stream into db on first read when persist enabled', async () => {
		const { service, insertBuilder } = makeService({
			stream: [
				['20-0', notification('n2', 'allowed')],
				['10-0', notification('n1', 'allowed')],
			],
			rows: [],
			persist: true,
		});

		await service.getNotifications('me', { limit: 3 });

		// backfill で stream の2件が insert される
		expect(insertBuilder.values).toHaveBeenCalled();
		expect(insertBuilder.insertedRows.map((r: any) => r.id)).toEqual(['n2', 'n1']);
		// フラグが立つ
		expect(service.redisClient.set).toHaveBeenCalledWith('notificationTimelineBackfilled:me', '1', 'EX', 86400);
	});

	test('backfill does not resurrect notifications older than the persisted flush boundary after a redis snapshot restore', async () => {
		const old = { ...notification('n1', 'allowed'), createdAt: new Date(500).toISOString() };
		const fresh = { ...notification('n2', 'allowed'), createdAt: new Date(2000).toISOString() };
		const { service, insertBuilder, transactionalNotificationRecordsRepository } = makeService({
			stream: [
				['20-0', fresh],
				['10-0', old],
			],
			rows: [],
			persist: true,
			flushedAt: 1000,
		});

		await service.getNotifications('me', { limit: 3 });

		// ウォーターマーク (1000) より古い n1 は書き戻されず、残っていた場合に備え削除される
		expect(insertBuilder.insertedRows.map((r: any) => r.id)).toEqual(['n2']);
		expect(transactionalNotificationRecordsRepository.delete).toHaveBeenCalled();
	});

	test('flushAllNotifications uses a boundary fixed before the db lock wait so concurrent new notifications survive', async () => {
		vi.useFakeTimers();
		try {
			const initialTime = new Date('2026-01-01T00:00:00.000Z');
			vi.setSystemTime(initialTime);
			const { service, manager } = makeService({ persist: true });
			let runTransaction: (() => Promise<void>) | undefined;
			manager.transaction = vi.fn((callback: (transactionManager: typeof manager) => Promise<unknown>) => new Promise<void>((resolve, reject) => {
				runTransaction = async () => {
					try {
						await callback(manager);
						resolve();
					} catch (err) {
						reject(err);
					}
				};
			}));

			const flushPromise = service.flushAllNotifications('me');
			expect(service.redisClient.del).toHaveBeenCalledWith('notificationTimeline:me');

			vi.setSystemTime(new Date(initialTime.getTime() + 1000));
			const concurrentNotificationCreatedAt = new Date();
			await runTransaction!();
			await flushPromise;

			const boundaryQuery = (manager.query.mock.calls as [string, unknown[]][]).find(([sql]) => sql.includes('GREATEST'));
			expect(boundaryQuery).toBeDefined();
			expect(boundaryQuery![0]).toContain('ON CONFLICT');
			expect((boundaryQuery![1] as [string, Date])[1].getTime()).toBe(initialTime.getTime());
			expect(concurrentNotificationCreatedAt.getTime()).toBeGreaterThan((boundaryQuery![1] as [string, Date])[1].getTime());
		} finally {
			vi.useRealTimers();
		}
	});

	test('getNotifications paginates forward from db when persist enabled', async () => {
		const { service } = makeService({
			rows: [rowOf(notification('n1', 'allowed')), rowOf(notification('n2', 'allowed'))],
			persist: true,
			backfilled: true,
		});

		// sinceId のみ: 新しい方向。'a' より後ろの id が昇順で返る
		const result = await service.getNotifications('me', { limit: 5, sinceId: 'a' });

		expect(result.map((x: MiNotification) => x.id)).toEqual(['n1', 'n2']);
	});
});
