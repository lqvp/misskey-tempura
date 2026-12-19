/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import type { MiUser } from '@/models/User.js';
import type { FollowHistoryRepository, FollowRequestHistoryRepository } from '@/models/_.js';
import type { CacheService } from '@/core/CacheService.js';
import type { QueryService } from '@/core/QueryService.js';
import type { UserEntityService } from '@/core/entities/UserEntityService.js';
import type { RoleService } from '@/core/RoleService.js';
import type { IdService } from '@/core/IdService.js';
import { HistoryService } from '@/core/HistoryService.js';

type WhereCall = {
	method: 'where' | 'andWhere' | 'orWhere';
	condition: unknown;
	params?: unknown;
};

type FakeHistoryRow = {
	id: string;
	type: string;
	fromUserId: string;
	toUserId: string;
	timestamp: Date;
};

function createWhereExpression(calls: WhereCall[]) {
	const expression = {
		where(condition: unknown, params?: unknown) {
			calls.push({ method: 'where', condition, params });
			return expression;
		},
		andWhere(condition: unknown, params?: unknown) {
			calls.push({ method: 'andWhere', condition, params });
			return expression;
		},
		orWhere(condition: unknown, params?: unknown) {
			calls.push({ method: 'orWhere', condition, params });
			return expression;
		},
	};
	return expression;
}

function invokeBrackets(brackets: unknown): WhereCall[] {
	const calls: WhereCall[] = [];
	(brackets as { whereFactory: (qb: unknown) => void }).whereFactory(createWhereExpression(calls));
	return calls;
}

class FakeQueryBuilder {
	public whereCalls: WhereCall[] = [];
	public andWhereCalls: WhereCall[] = [];
	public orWhereCalls: WhereCall[] = [];
	public leftJoinAndSelectCalls: Array<[string, string]> = [];
	public orderByCalls: Array<[string, 'ASC' | 'DESC']> = [];
	public takeValues: number[] = [];
	public deleteCalled = false;
	public fromTable: string | undefined;
	public executeMock = vi.fn(async () => ({}));

	constructor(public rows: FakeHistoryRow[] = []) {}

	where(condition: unknown, params?: unknown): this {
		this.whereCalls.push({ method: 'where', condition, params });
		return this;
	}

	andWhere(condition: unknown, params?: unknown): this {
		this.andWhereCalls.push({ method: 'andWhere', condition, params });
		return this;
	}

	orWhere(condition: unknown, params?: unknown): this {
		this.orWhereCalls.push({ method: 'orWhere', condition, params });
		return this;
	}

	leftJoinAndSelect(property: string, alias: string): this {
		this.leftJoinAndSelectCalls.push([property, alias]);
		return this;
	}

	orderBy(property: string, direction: 'ASC' | 'DESC'): this {
		this.orderByCalls.push([property, direction]);
		return this;
	}

	take(limit: number): this {
		this.takeValues.push(limit);
		return this;
	}

	delete(): this {
		this.deleteCalled = true;
		return this;
	}

	from(tableName: string): this {
		this.fromTable = tableName;
		return this;
	}

	async getMany(): Promise<FakeHistoryRow[]> {
		return this.rows;
	}

	async execute(): Promise<unknown> {
		return this.executeMock();
	}
}

class FakeHistoryRepository {
	public selectQueryBuilder: FakeQueryBuilder;
	public deleteQueryBuilder = new FakeQueryBuilder();
	public createQueryBuilderAliases: Array<string | undefined> = [];
	public metadata: { tableName: string };

	constructor(tableName: string, rows: FakeHistoryRow[] = []) {
		this.metadata = { tableName };
		this.selectQueryBuilder = new FakeQueryBuilder(rows);
	}

	createQueryBuilder(alias?: string): FakeQueryBuilder {
		this.createQueryBuilderAliases.push(alias);
		return alias === 'history' ? this.selectQueryBuilder : this.deleteQueryBuilder;
	}
}

function makeService() {
	const followHistoryRepository = new FakeHistoryRepository('follow_history');
	const followRequestHistoryRepository = new FakeHistoryRepository('follow_request_history');
	const cacheService = {
		userBlockedCache: {
			fetch: vi.fn(async () => new Set<string>()),
		},
		userFollowingsCache: {
			fetch: vi.fn(async () => ({})),
			delete: vi.fn(async () => {}),
		},
	};
	const queryService = {
		makePaginationQuery: vi.fn((query: unknown) => query),
	};
	const userEntityService = {
		pack: vi.fn(async (user: unknown) => user),
	};
	const service = new HistoryService(
		cacheService as unknown as CacheService,
		queryService as unknown as QueryService,
		userEntityService as unknown as UserEntityService,
		{} as RoleService,
		{} as IdService,
		followHistoryRepository as unknown as FollowHistoryRepository,
		followRequestHistoryRepository as unknown as FollowRequestHistoryRepository,
	);

	return {
		service,
		followHistoryRepository,
		followRequestHistoryRepository,
		cacheService,
		queryService,
	};
}

function expectDefaultListCondition(
	queryBuilder: FakeQueryBuilder,
	meId: string,
	fromTypes: readonly string[],
	toTypes: readonly string[],
) {
	const outerCalls = invokeBrackets(queryBuilder.andWhereCalls[0].condition);
	expect(outerCalls.map(call => call.method)).toEqual(['where', 'orWhere']);
	expect(invokeBrackets(outerCalls[0].condition)).toEqual([
		{ method: 'where', condition: 'history.fromUserId = :meId', params: { meId } },
		{ method: 'andWhere', condition: 'history.type IN (:...fromTypes)', params: { fromTypes } },
	]);
	expect(invokeBrackets(outerCalls[1].condition)).toEqual([
		{ method: 'where', condition: 'history.toUserId = :meId', params: { meId } },
		{ method: 'andWhere', condition: 'history.type IN (:...toTypes)', params: { toTypes } },
	]);
}

function expectDeleteCondition(
	queryBuilder: FakeQueryBuilder,
	meId: string,
	fromTypes: readonly string[],
	toTypes: readonly string[],
) {
	const outerCalls = invokeBrackets(queryBuilder.whereCalls[0].condition);
	expect(outerCalls.map(call => call.method)).toEqual(['where', 'orWhere']);
	expect(invokeBrackets(outerCalls[0].condition)).toEqual([
		{ method: 'where', condition: 'fromUserId = :meId', params: { meId } },
		{ method: 'andWhere', condition: 'type IN (:...fromTypes)', params: { fromTypes } },
	]);
	expect(invokeBrackets(outerCalls[1].condition)).toEqual([
		{ method: 'where', condition: 'toUserId = :meId', params: { meId } },
		{ method: 'andWhere', condition: 'type IN (:...toTypes)', params: { toTypes } },
	]);
}

const me = { id: 'me' } as MiUser;

describe('HistoryService', () => {
	describe('executeFollowHistoryQuery', () => {
		test.each([
			{ type: 'follow', field: 'fromUserId' },
			{ type: 'unFollow', field: 'fromUserId' },
			{ type: 'wasFollow', field: 'toUserId' },
			{ type: 'wasUnFollow', field: 'toUserId' },
			{ type: 'blocked', field: 'fromUserId' },
			{ type: 'unBlocked', field: 'fromUserId' },
			{ type: 'wasBlocked', field: 'toUserId' },
			{ type: 'wasUnBlocked', field: 'toUserId' },
		] as const)('type=$type のfilter方向を維持する', async ({ type, field }) => {
			const { service, followHistoryRepository } = makeService();

			await service.executeFollowHistoryQuery({ type, limit: 10 }, me);

			expect(followHistoryRepository.selectQueryBuilder.andWhereCalls).toEqual([
				{ method: 'andWhere', condition: `history.${field} = :meId`, params: { meId: me.id } },
				{ method: 'andWhere', condition: 'history.type = :type', params: { type } },
			]);
		});

		test('type未指定時は送受信両方のfollow履歴を対象にする', async () => {
			const { service, followHistoryRepository } = makeService();

			await service.executeFollowHistoryQuery({ limit: 10 }, me);

			expectDefaultListCondition(
				followHistoryRepository.selectQueryBuilder,
				me.id,
				['follow', 'unFollow', 'blocked', 'unBlocked'],
				['wasFollow', 'wasUnFollow', 'wasBlocked', 'wasUnBlocked'],
			);
		});

		test('delete指定時はfollowings cacheを消してから履歴を削除する', async () => {
			const { service, followHistoryRepository, cacheService } = makeService();
			const events: string[] = [];
			cacheService.userFollowingsCache.delete.mockImplementation(async () => {
				events.push('cache-delete');
			});
			followHistoryRepository.deleteQueryBuilder.executeMock.mockImplementation(async () => {
				events.push('delete-execute');
				return {};
			});

			const result = await service.executeFollowHistoryQuery({ delete: true, limit: 10 }, me);

			expect(result).toEqual([]);
			expect(events).toEqual(['cache-delete', 'delete-execute']);
			expect(followHistoryRepository.createQueryBuilderAliases).toEqual([undefined]);
			expect(followHistoryRepository.deleteQueryBuilder.deleteCalled).toBe(true);
			expect(followHistoryRepository.deleteQueryBuilder.fromTable).toBe('follow_history');
			expectDeleteCondition(
				followHistoryRepository.deleteQueryBuilder,
				me.id,
				['follow', 'unFollow', 'blocked', 'unBlocked'],
				['wasFollow', 'wasUnFollow', 'wasBlocked', 'wasUnBlocked'],
			);
		});
	});

	describe('executeFollowRequestHistoryQuery', () => {
		test.each([
			{ type: 'sent', field: 'fromUserId' },
			{ type: 'received', field: 'toUserId' },
			{ type: 'approved', field: 'toUserId' },
			{ type: 'rejected', field: 'toUserId' },
			{ type: 'wasApproved', field: 'fromUserId' },
			{ type: 'wasRejected', field: 'fromUserId' },
			{ type: 'wasBlocked', field: 'fromUserId' },
			{ type: 'wasUnBlocked', field: 'fromUserId' },
		] as const)('type=$type のfilter方向を維持する', async ({ type, field }) => {
			const { service, followRequestHistoryRepository } = makeService();

			await service.executeFollowRequestHistoryQuery({ type, limit: 10 }, me);

			expect(followRequestHistoryRepository.selectQueryBuilder.andWhereCalls).toEqual([
				{ method: 'andWhere', condition: `history.${field} = :meId`, params: { meId: me.id } },
				{ method: 'andWhere', condition: 'history.type = :type', params: { type } },
			]);
		});

		test('type=null時は送受信両方のfollow request履歴を対象にする', async () => {
			const { service, followRequestHistoryRepository } = makeService();

			await service.executeFollowRequestHistoryQuery({ type: null, limit: 10 }, me);

			expectDefaultListCondition(
				followRequestHistoryRepository.selectQueryBuilder,
				me.id,
				['sent', 'wasApproved', 'wasRejected', 'wasBlocked', 'wasUnBlocked'],
				['received', 'approved', 'rejected'],
			);
		});

		test('delete指定時はfollowings cacheを消さずに履歴を削除する', async () => {
			const { service, followRequestHistoryRepository, cacheService } = makeService();

			const result = await service.executeFollowRequestHistoryQuery({ delete: true, limit: 10 }, me);

			expect(result).toEqual([]);
			expect(cacheService.userFollowingsCache.delete).not.toHaveBeenCalled();
			expect(followRequestHistoryRepository.createQueryBuilderAliases).toEqual([undefined]);
			expect(followRequestHistoryRepository.deleteQueryBuilder.deleteCalled).toBe(true);
			expect(followRequestHistoryRepository.deleteQueryBuilder.fromTable).toBe('follow_request_history');
			expectDeleteCondition(
				followRequestHistoryRepository.deleteQueryBuilder,
				me.id,
				['sent', 'wasApproved', 'wasRejected', 'wasBlocked', 'wasUnBlocked'],
				['received', 'approved', 'rejected'],
			);
		});
	});

	test('pagination・join・blocked filter・sort・limit・mappingを適用する', async () => {
		const timestamp = new Date('2024-01-02T03:04:05.000Z');
		const row = {
			id: 'history1',
			type: 'follow',
			fromUserId: 'from-user',
			toUserId: 'to-user',
			timestamp,
		};
		const { service, followHistoryRepository, cacheService, queryService } = makeService();
		followHistoryRepository.selectQueryBuilder.rows.push(row);
		cacheService.userBlockedCache.fetch.mockResolvedValue(new Set(['blocked-user']));
		cacheService.userFollowingsCache.fetch.mockResolvedValue({ 'from-user': { withReplies: true } });

		const result = await service.executeFollowHistoryQuery({
			type: 'follow',
			sinceId: 'since-id',
			untilId: 'until-id',
			limit: 5,
		}, me);

		const queryBuilder = followHistoryRepository.selectQueryBuilder;
		expect(queryService.makePaginationQuery).toHaveBeenCalledWith(queryBuilder, 'since-id', 'until-id');
		expect(queryBuilder.leftJoinAndSelectCalls).toEqual([
			['history.fromUser', 'fromUser'],
			['history.toUser', 'toUser'],
		]);
		const blockedFilterCalls = invokeBrackets(queryBuilder.andWhereCalls[2].condition);
		expect(blockedFilterCalls.map(call => call.method)).toEqual(['where', 'orWhere']);
		expect(blockedFilterCalls[0]).toEqual({
			method: 'where',
			condition: 'history.type IN (:...exemptTypes)',
			params: { exemptTypes: ['blocked', 'unBlocked', 'wasBlocked', 'wasUnBlocked'] },
		});
		expect(invokeBrackets(blockedFilterCalls[1].condition)).toEqual([
			{ method: 'where', condition: 'history.fromUserId NOT IN (:...blockedUserIds)', params: { blockedUserIds: ['blocked-user'] } },
			{ method: 'andWhere', condition: 'history.toUserId NOT IN (:...blockedUserIds)', params: { blockedUserIds: ['blocked-user'] } },
		]);
		expect(queryBuilder.orderByCalls).toEqual([['history.timestamp', 'DESC']]);
		expect(queryBuilder.takeValues).toEqual([5]);
		expect(result).toEqual([{
			id: 'history1',
			type: 'follow',
			fromUser: 'from-user',
			toUser: 'to-user',
			timestamp: timestamp.toISOString(),
			isFollowing: true,
		}]);
	});
});
