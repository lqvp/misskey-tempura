/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { GlobalModule } from '@/GlobalModule.js';
import { DI } from '@/di-symbols.js';
import { FollowingsRepository, MiUser, UsersRepository } from '@/models/_.js';
import { genAidx } from '@/misc/id/aidx.js';
import { secureRndstr } from '@/misc/secure-rndstr.js';
import { ApDeliverManagerService } from '@/core/activitypub/ApDeliverManagerService.js';
import type { IActivity } from '@/core/activitypub/type.js';

function aidx() {
	return genAidx(Date.now());
}

describe('ApDeliverManagerService follower inbox query', () => {
	let app: TestingModule;
	let usersRepository: UsersRepository;
	let followingsRepository: FollowingsRepository;
	let queueService: { deliverMany: ReturnType<typeof vi.fn> };
	let service: ApDeliverManagerService;

	async function createUser(data: Partial<MiUser> = {}) {
		const username = secureRndstr(16);
		const inserted = await usersRepository.insert({
			id: aidx(),
			username,
			usernameLower: username,
			...data,
		});
		return await usersRepository.findOneByOrFail(inserted.identifiers[0]);
	}

	async function createFollowerFixture() {
		const actor = await createUser({ host: null });
		const [shared1, shared2, personal, otherHost, noInbox] = await Promise.all([
			createUser({ host: 'example.com' }),
			createUser({ host: 'example.com' }),
			createUser({ host: 'example.com' }),
			createUser({ host: 'other.example.com' }),
			createUser({ host: 'no-inbox.example.com' }),
		]);

		await followingsRepository.insert([
			{
				id: aidx(),
				followerId: shared1.id,
				followeeId: actor.id,
				followerHost: 'example.com',
				followeeHost: null,
				followerInbox: 'https://example.com/users/shared1/inbox',
				followerSharedInbox: 'https://example.com/inbox',
			},
			{
				id: aidx(),
				followerId: shared2.id,
				followeeId: actor.id,
				followerHost: 'example.com',
				followeeHost: null,
				followerInbox: 'https://example.com/users/shared2/inbox',
				followerSharedInbox: 'https://example.com/inbox',
			},
			{
				id: aidx(),
				followerId: personal.id,
				followeeId: actor.id,
				followerHost: 'example.com',
				followeeHost: null,
				followerInbox: 'https://example.com/users/personal/inbox',
				followerSharedInbox: null,
			},
			{
				id: aidx(),
				followerId: otherHost.id,
				followeeId: actor.id,
				followerHost: 'other.example.com',
				followeeHost: null,
				followerInbox: 'https://other.example.com/users/personal/inbox',
				followerSharedInbox: null,
			},
			{
				id: aidx(),
				followerId: noInbox.id,
				followeeId: actor.id,
				followerHost: 'no-inbox.example.com',
				followeeHost: null,
				followerInbox: null,
				followerSharedInbox: null,
			},
		]);

		return actor;
	}

	function createManager(actor: MiUser) {
		return service.createDeliverManager({ id: actor.id, host: null }, { type: 'Create' } as IActivity);
	}

	beforeAll(async () => {
		app = await Test.createTestingModule({
			imports: [GlobalModule],
		}).compile();
		await app.init();

		usersRepository = app.get(DI.usersRepository);
		followingsRepository = app.get(DI.followingsRepository);
		queueService = { deliverMany: vi.fn(async () => undefined) };
		const logger = { createSubLogger: vi.fn(() => ({ warn: vi.fn() })) };
		service = new ApDeliverManagerService(
			followingsRepository,
			{} as any,
			queueService as any,
			{ getLogger: vi.fn(() => logger) } as any,
		);
	});

	afterEach(async () => {
		queueService.deliverMany.mockClear();
		await followingsRepository.createQueryBuilder().delete().execute();
		await usersRepository.createQueryBuilder().delete().execute();
	});

	afterAll(async () => {
		await app.close();
	});

	test('effective inbox を DB 側で重複排除し shared 判定を保持する', async () => {
		const actor = await createFollowerFixture();
		const manager = createManager(actor);

		manager.addFollowersRecipe();
		await manager.execute();

		const inboxes = queueService.deliverMany.mock.calls[0][2] as Map<string, boolean>;
		expect([...inboxes.keys()].sort()).toEqual([
			'https://example.com/inbox',
			'https://example.com/users/personal/inbox',
			'https://other.example.com/users/personal/inbox',
		]);
		expect(inboxes.get('https://example.com/inbox')).toBe(true);
		expect(inboxes.get('https://example.com/users/personal/inbox')).toBe(false);
		expect(inboxes.get('https://other.example.com/users/personal/inbox')).toBe(false);
	});

	test('selective followers の include 条件を DB クエリへ適用する', async () => {
		const actor = await createFollowerFixture();
		const manager = createManager(actor);

		manager.addSelectiveFollowersRecipe({ mode: 'include', hosts: ['example.com'] });
		await manager.execute();

		const inboxes = queueService.deliverMany.mock.calls[0][2] as Map<string, boolean>;
		expect([...inboxes.keys()].sort()).toEqual([
			'https://example.com/inbox',
			'https://example.com/users/personal/inbox',
		]);
		expect(inboxes.get('https://example.com/inbox')).toBe(true);
		expect(inboxes.get('https://example.com/users/personal/inbox')).toBe(false);
	});
});
