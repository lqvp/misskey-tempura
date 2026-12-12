/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { DeleteAccountProcessorService } from '@/queue/processors/DeleteAccountProcessorService.js';

type FollowingRow = { id: string; followerId: string; followeeId: string };

type TestUser = {
	id: string;
	host: string | null;
	uri: string | null;
	inbox: string | null;
	sharedInbox: string | null;
};

function unwrapFindOperator(value: unknown): unknown {
	return value != null && typeof value === 'object' && '_value' in value ? (value as { _value: unknown })._value : value;
}

function testUser(id: string): TestUser {
	return {
		id,
		host: null,
		uri: null,
		inbox: null,
		sharedInbox: null,
	};
}

function createService(options: {
	user: TestUser;
	followings?: FollowingRow[];
	unfollowError?: (row: FollowingRow) => Error | undefined;
}) {
	const state = {
		followings: [...(options.followings ?? [])],
	};
	const users = new Map<string, TestUser>([[options.user.id, options.user]]);
	for (const relation of state.followings) {
		if (!users.has(relation.followerId)) users.set(relation.followerId, testUser(relation.followerId));
		if (!users.has(relation.followeeId)) users.set(relation.followeeId, testUser(relation.followeeId));
	}

	const usersRepository = {
		findOneBy: vi.fn(async ({ id }: { id: string }) => users.get(id) ?? null),
		find: vi.fn(async (options: { where: { id: unknown } }) => {
			const ids = unwrapFindOperator(options.where.id) as string[];
			return ids.map(id => users.get(id)).filter(user => user != null);
		}),
		delete: vi.fn(async () => ({})),
	};
	const followingsRepository = {
		find: vi.fn(async (options: {
			where: { followerId?: string; followeeId?: string; id?: unknown };
			take: number;
		}) => {
			const cursor = unwrapFindOperator(options.where.id) as string | undefined;
			return state.followings
				.filter(row => options.where.followerId == null || row.followerId === options.where.followerId)
				.filter(row => options.where.followeeId == null || row.followeeId === options.where.followeeId)
				.filter(row => cursor == null || row.id > cursor)
				.sort((a, b) => a.id.localeCompare(b.id))
				.slice(0, options.take);
		}),
	};
	const notesRepository = { find: vi.fn(async () => []) };
	const userFollowingService = {
		unfollow: vi.fn(async (follower: TestUser, followee: TestUser) => {
			const row = state.followings.find(row => row.followerId === follower.id && row.followeeId === followee.id);
			if (row == null) return;
			const error = options.unfollowError?.(row);
			if (error != null) throw error;
			state.followings = state.followings.filter(candidate => candidate !== row);
		}),
	};
	const logger = { info: vi.fn(), succ: vi.fn(), warn: vi.fn() };
	const globalEventService = { publishInternalEvent: vi.fn() };
	const llmJobService = { deleteUserJobs: vi.fn(async () => {}) };
	const service = new DeleteAccountProcessorService(
		usersRepository as any,
		{ findOneByOrFail: vi.fn(async () => ({ email: null, emailVerified: false })) } as any,
		notesRepository as any,
		{ find: vi.fn(async () => []) } as any,
		{ find: vi.fn(async () => []) } as any,
		{ query: vi.fn(async () => []) } as any,
		followingsRepository as any,
		{ deleteFileSync: vi.fn() } as any,
		{ delete: vi.fn() } as any,
		{ sendEmail: vi.fn() } as any,
		{ logger: { createSubLogger: vi.fn(() => logger) } } as any,
		{ unindexNote: vi.fn() } as any,
		{ fetch: vi.fn(async () => ({ id: 'system-actor' })) } as any,
		userFollowingService as any,
		globalEventService as any,
		llmJobService as any,
	);

	return {
		service,
		state,
		usersRepository,
		notesRepository,
		userFollowingService,
		globalEventService,
		llmJobService,
	};
}

describe('DeleteAccountProcessorService', () => {
	test('削除対象ユーザーのフォロー・フォロワー関係を silent + force で解除する', async () => {
		const user = testUser('deleted-user');
		const unrelated = { id: '003', followerId: 'alice', followeeId: 'bob' };
		const fixture = createService({
			user,
			followings: [
				{ id: '001', followerId: user.id, followeeId: 'alice' },
				{ id: '002', followerId: 'bob', followeeId: user.id },
				unrelated,
			],
		});

		const result = await fixture.service.process({
			data: { user: { id: user.id }, soft: false },
		} as any);

		expect(result).toBe('Account deleted');
		expect(fixture.state.followings).toEqual([unrelated]);
		expect(fixture.userFollowingService.unfollow).toHaveBeenCalledTimes(2);
		expect(fixture.userFollowingService.unfollow).toHaveBeenNthCalledWith(1,
			expect.objectContaining({ id: user.id }),
			expect.objectContaining({ id: 'alice' }),
			true,
			true,
		);
		expect(fixture.userFollowingService.unfollow).toHaveBeenNthCalledWith(2,
			expect.objectContaining({ id: 'bob' }),
			expect.objectContaining({ id: user.id }),
			true,
			true,
		);
		expect(fixture.llmJobService.deleteUserJobs).toHaveBeenCalledExactlyOnceWith(user.id);
		expect(fixture.usersRepository.delete).toHaveBeenCalledExactlyOnceWith(user.id);
		expect(fixture.globalEventService.publishInternalEvent).toHaveBeenCalledExactlyOnceWith('userChangeDeletedState', { id: user.id, isDeleted: true });
	});

	test('soft削除ではユーザー行を物理削除しない', async () => {
		const user = testUser('deleted-user');
		const fixture = createService({ user });

		await fixture.service.process({
			data: { user: { id: user.id }, soft: true },
		} as any);

		expect(fixture.usersRepository.delete).not.toHaveBeenCalled();
		expect(fixture.globalEventService.publishInternalEvent).not.toHaveBeenCalled();
	});

	test('フォロー関係の解除に失敗した場合は後続の削除処理へ進まない', async () => {
		const user = testUser('deleted-user');
		const fixture = createService({
			user,
			followings: [
				{ id: '001', followerId: user.id, followeeId: 'alice' },
			],
			unfollowError: () => new Error('unfollow failed'),
		});

		await expect(fixture.service.process({
			data: { user: { id: user.id }, soft: false },
		} as any)).rejects.toThrow('Failed to unfollow 1 relation(s)');

		expect(fixture.state.followings).toHaveLength(1);
		expect(fixture.notesRepository.find).not.toHaveBeenCalled();
		expect(fixture.usersRepository.delete).not.toHaveBeenCalled();
	});
});
