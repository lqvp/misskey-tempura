/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { ApDeliverManagerService } from '@/core/activitypub/ApDeliverManagerService.js';
import type { IActivity } from '@/core/activitypub/type.js';

function createService(rows: { inbox: string; isShared: boolean }[] = []) {
	const queryBuilder = {
		select: vi.fn().mockReturnThis(),
		addSelect: vi.fn().mockReturnThis(),
		where: vi.fn().mockReturnThis(),
		andWhere: vi.fn().mockReturnThis(),
		groupBy: vi.fn().mockReturnThis(),
		getRawMany: vi.fn(async () => rows),
	};
	const followingsRepository = {
		createQueryBuilder: vi.fn(() => queryBuilder),
	};
	const queueService = {
		deliverMany: vi.fn(async () => undefined),
	};
	const logger = {
		createSubLogger: vi.fn(() => ({ warn: vi.fn() })),
	};
	const loggerService = {
		getLogger: vi.fn(() => logger),
	};
	const service = new ApDeliverManagerService(
		followingsRepository as any,
		{} as any,
		queueService as any,
		loggerService as any,
	);

	return { service, followingsRepository, queryBuilder, queueService };
}

function createManager(service: ApDeliverManagerService) {
	return service.createDeliverManager({ id: 'actor', host: null }, { type: 'Create' } as IActivity);
}

describe('ApDeliverManagerService deliveryTargets', () => {
	test('include の hosts を正規化して followerHost 検索に使う', async () => {
		const { service, queryBuilder } = createService();
		const manager = createManager(service);

		manager.addSelectiveFollowersRecipe({
			mode: 'include',
			hosts: [' FOLLOWER.Example.com ', '例え.jp', 'example.com:443', 'example.com:8443', 'example.com'],
		});
		await manager.execute();

		expect(queryBuilder.andWhere).toHaveBeenCalledWith(
			'"following"."followerHost" IN (:...targetHosts)',
			{ targetHosts: ['follower.example.com', 'xn--r8jz45g.jp', 'example.com', 'example.com:8443'] },
		);
	});

	test('exclude の hosts を正規化して followerHost 検索に使う', async () => {
		const { service, queryBuilder } = createService();
		const manager = createManager(service);

		manager.addSelectiveFollowersRecipe({
			mode: 'exclude',
			hosts: [' Excluded.Example.com ', 'xn--r8jz45g.jp'],
		});
		await manager.execute();

		expect(queryBuilder.andWhere).toHaveBeenCalledWith(
			'"following"."followerHost" NOT IN (:...targetHosts)',
			{ targetHosts: ['excluded.example.com', 'xn--r8jz45g.jp'] },
		);
	});

	test('include の正規化後 hosts が空ならフォロワー検索をしない', async () => {
		const { service, followingsRepository, queueService } = createService();
		const manager = createManager(service);

		manager.addSelectiveFollowersRecipe({ mode: 'include', hosts: ['example .com'] });
		await manager.execute();

		expect(followingsRepository.createQueryBuilder).not.toHaveBeenCalled();
		expect(queueService.deliverMany).toHaveBeenCalledWith({ id: 'actor' }, { type: 'Create' }, new Map());
	});
});

describe('ApDeliverManagerService follower inboxes', () => {
	test('DB 側で effective inbox を重複排除するクエリを使う', async () => {
		const { service, queryBuilder } = createService();
		const manager = createManager(service);

		manager.addFollowersRecipe();
		await manager.execute();

		const inboxExpression = 'COALESCE("following"."followerSharedInbox", "following"."followerInbox")';
		expect(queryBuilder.select).toHaveBeenCalledWith(inboxExpression, 'inbox');
		expect(queryBuilder.addSelect).toHaveBeenCalledWith('BOOL_OR(("following"."followerSharedInbox" IS NOT NULL))', 'isShared');
		expect(queryBuilder.groupBy).toHaveBeenCalledWith(inboxExpression);
	});

	test('DISTINCT 済みの inbox と shared 判定を deliverMany へ渡す', async () => {
		const rows = [
			{ inbox: 'https://shared.example/inbox', isShared: true },
			{ inbox: 'https://personal.example/inbox', isShared: false },
		];
		const { service, queueService } = createService(rows);
		const manager = createManager(service);

		manager.addFollowersRecipe();
		await manager.execute();

		expect(queueService.deliverMany).toHaveBeenCalledWith(
			{ id: 'actor' },
			{ type: 'Create' },
			new Map([
				['https://shared.example/inbox', true],
				['https://personal.example/inbox', false],
			]),
		);
	});
});
