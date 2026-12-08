/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as assert from 'assert';
import { describe, test, vi } from 'vitest';
import { BackfillRemoteRegisteredAtProcessorService } from '@/queue/processors/BackfillRemoteRegisteredAtProcessorService.js';
import type { MiRemoteUser } from '@/models/User.js';

function createQueryBuilder(users: MiRemoteUser[]) {
	return {
		where() { return this; },
		andWhere() { return this; },
		orderBy() { return this; },
		take() { return this; },
		getMany: vi.fn().mockResolvedValue(users),
	};
}

function createService(users: MiRemoteUser[], remoteResponse: unknown) {
	const usersRepository = {
		createQueryBuilder: vi.fn()
			.mockReturnValueOnce(createQueryBuilder(users))
			.mockReturnValueOnce(createQueryBuilder([])),
		update: vi.fn().mockResolvedValue({ affected: 1 }),
	};
	const httpRequestService = {
		send: vi.fn().mockResolvedValue({
			ok: true,
			json: vi.fn().mockResolvedValue(remoteResponse),
		}),
	};
	const queueService = {};
	const queueLoggerService = {
		logger: {
			createSubLogger: () => ({
				succ: vi.fn(),
				warn: vi.fn(),
			}),
		},
	};
	const resolver = {
		resolve: vi.fn().mockResolvedValue({}),
	};
	const apResolverService = {
		createResolver: vi.fn().mockResolvedValue(resolver),
	};

	const service = new BackfillRemoteRegisteredAtProcessorService(
		usersRepository as any,
		httpRequestService as any,
		queueService as any,
		queueLoggerService as any,
		apResolverService as any,
	);

	return { service, usersRepository, httpRequestService, resolver, apResolverService };
}

function remoteUser(id: string, username: string, remoteUserId: string): MiRemoteUser {
	return {
		id,
		username,
		host: 'remote.test',
		uri: `https://remote.test/users/${remoteUserId}`,
	} as MiRemoteUser;
}

describe('BackfillRemoteRegisteredAtProcessorService', () => {
	test('Misskey API の createdAt を一致した remote user だけへ反映する', async () => {
		const users = [
			remoteUser('local1', 'Alice', 'remote1'),
			remoteUser('local2', 'Bob', 'remote2'),
		];
		const { service, usersRepository, httpRequestService } = createService(users, [
			{ id: 'remote1', username: 'Alice', createdAt: '2023-01-02T03:04:05.000Z' },
			{ id: 'remote2', username: 'NotBob', createdAt: '2024-01-02T03:04:05.000Z' },
		]);

		await service.process();

		assert.deepStrictEqual(JSON.parse((httpRequestService.send.mock.calls[0][1] as any).body), { userIds: ['remote1', 'remote2'] });
		assert.strictEqual(usersRepository.update.mock.calls.length, 1);
		assert.strictEqual(usersRepository.update.mock.calls[0][0], 'local1');
		assert.strictEqual(usersRepository.update.mock.calls[0][1].registeredAt.toISOString(), '2023-01-02T03:04:05.000Z');
	});

	test('不正な createdAt は反映しない', async () => {
		const users = [remoteUser('local1', 'Alice', 'remote1')];
		const { service, usersRepository } = createService(users, [
			{ id: 'remote1', username: 'Alice', createdAt: '2999-01-02T03:04:05.000Z' },
		]);

		await service.process();

		assert.strictEqual(usersRepository.update.mock.calls.length, 0);
	});

	test('bulk API で取れないユーザーは actor の published を使う', async () => {
		const user = remoteUser('local1', 'Alice', 'remote1');
		const { service, usersRepository, resolver } = createService([user], []);
		resolver.resolve.mockResolvedValue({
			id: user.uri,
			published: '2022-03-04T05:06:07.000Z',
		});

		await service.process();

		assert.strictEqual(usersRepository.update.mock.calls.length, 1);
		assert.strictEqual(usersRepository.update.mock.calls[0][0], 'local1');
		assert.strictEqual(usersRepository.update.mock.calls[0][1].registeredAt.toISOString(), '2022-03-04T05:06:07.000Z');
	});

	test('bulk API へ到達できないホストでは actor fetch しない', async () => {
		const user = remoteUser('local1', 'Alice', 'remote1');
		const { service, httpRequestService, apResolverService } = createService([user], []);
		httpRequestService.send.mockRejectedValue(new Error('connect timeout'));

		await service.process();

		assert.strictEqual(apResolverService.createResolver.mock.calls.length, 0);
	});

	test('Misskey 形式でない URI でも actor の published を使う', async () => {
		const user = {
			...remoteUser('local1', 'Alice', 'remote1'),
			uri: 'https://remote.test/actor/Alice',
		} as MiRemoteUser;
		const { service, usersRepository, httpRequestService, resolver } = createService([user], []);
		resolver.resolve.mockResolvedValue({
			id: user.uri,
			published: '2021-05-06T07:08:09.000Z',
		});

		await service.process();

		assert.strictEqual(httpRequestService.send.mock.calls.length, 0);
		assert.strictEqual(usersRepository.update.mock.calls[0][1].registeredAt.toISOString(), '2021-05-06T07:08:09.000Z');
	});
});
