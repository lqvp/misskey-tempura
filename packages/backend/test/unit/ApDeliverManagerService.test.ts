/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { In, Not } from 'typeorm';
import { ApDeliverManagerService } from '@/core/activitypub/ApDeliverManagerService.js';
import type { IActivity } from '@/core/activitypub/type.js';

function createService() {
	const followingsRepository = {
		find: vi.fn(async () => []),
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

	return { service, followingsRepository, queueService };
}

function createManager(service: ApDeliverManagerService) {
	return service.createDeliverManager({ id: 'actor', host: null }, { type: 'Create' } as IActivity);
}

describe('ApDeliverManagerService deliveryTargets', () => {
	test('include の hosts を正規化して followerHost 検索に使う', async () => {
		const { service, followingsRepository } = createService();
		const manager = createManager(service);

		manager.addSelectiveFollowersRecipe({
			mode: 'include',
			hosts: [' FOLLOWER.Example.com ', '例え.jp', 'example.com:443', 'example.com:8443', 'example.com'],
		});
		await manager.execute();

		expect(followingsRepository.find).toHaveBeenCalledWith(expect.objectContaining({
			where: expect.objectContaining({
				followerHost: In(['follower.example.com', 'xn--r8jz45g.jp', 'example.com', 'example.com:8443']),
			}),
		}));
	});

	test('exclude の hosts を正規化して followerHost 検索に使う', async () => {
		const { service, followingsRepository } = createService();
		const manager = createManager(service);

		manager.addSelectiveFollowersRecipe({
			mode: 'exclude',
			hosts: [' Excluded.Example.com ', 'xn--r8jz45g.jp'],
		});
		await manager.execute();

		expect(followingsRepository.find).toHaveBeenCalledWith(expect.objectContaining({
			where: expect.objectContaining({
				followerHost: Not(In(['excluded.example.com', 'xn--r8jz45g.jp'])),
			}),
		}));
	});

	test('include の正規化後 hosts が空ならフォロワー検索をしない', async () => {
		const { service, followingsRepository, queueService } = createService();
		const manager = createManager(service);

		manager.addSelectiveFollowersRecipe({ mode: 'include', hosts: ['example .com'] });
		await manager.execute();

		expect(followingsRepository.find).not.toHaveBeenCalled();
		expect(queueService.deliverMany).toHaveBeenCalledWith({ id: 'actor' }, { type: 'Create' }, new Map());
	});
});
