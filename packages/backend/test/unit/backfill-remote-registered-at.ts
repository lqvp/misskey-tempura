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
	const logger = {
		succ: vi.fn(),
		warn: vi.fn(),
	};
	const queueLoggerService = {
		logger: {
			createSubLogger: () => logger,
		},
	};
	const resolver = {
		resolve: vi.fn().mockResolvedValue({}),
	};
	const apResolverService = {
		createResolver: vi.fn().mockResolvedValue(resolver),
	};
	const utilityService = {
		isFederationAllowedHost: vi.fn().mockReturnValue(true),
	};

	const service = new BackfillRemoteRegisteredAtProcessorService(
		usersRepository as any,
		httpRequestService as any,
		queueService as any,
		queueLoggerService as any,
		apResolverService as any,
		utilityService as any,
	);

	return { service, usersRepository, httpRequestService, resolver, apResolverService, utilityService, logger };
}

function remoteUser(id: string, username: string, remoteUserId: string, host = 'remote.test'): MiRemoteUser {
	return {
		id,
		username,
		host,
		uri: `https://${host}/users/${remoteUserId}`,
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
		assert.strictEqual(usersRepository.update.mock.calls[0][0].id, 'local1');
		assert.strictEqual(usersRepository.update.mock.calls[0][0].registeredAt._type, 'isNull');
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

	test('PostgreSQLの範囲外になり得る古代の createdAt は反映しない', async () => {
		const users = [remoteUser('local1', 'Alice', 'remote1')];
		const { service, usersRepository } = createService(users, [
			{ id: 'remote1', username: 'Alice', createdAt: '-005000-01-02T03:04:05.000Z' },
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
		assert.strictEqual(usersRepository.update.mock.calls[0][0].id, 'local1');
		assert.strictEqual(usersRepository.update.mock.calls[0][0].registeredAt._type, 'isNull');
		assert.strictEqual(usersRepository.update.mock.calls[0][1].registeredAt.toISOString(), '2022-03-04T05:06:07.000Z');
	});

	test('bulk API へ到達できないホストでは actor fetch しない', async () => {
		const user = remoteUser('local1', 'Alice', 'remote1');
		const { service, httpRequestService, apResolverService } = createService([user], []);
		httpRequestService.send.mockRejectedValue(new Error('connect timeout'));

		await service.process();

		assert.strictEqual(apResolverService.createResolver.mock.calls.length, 0);
	});

	test('bulk API が途中で到達不能になったホストでは actor fetch しない', async () => {
		const users = Array.from({ length: 101 }, (_, i) => remoteUser(`local${i}`, `User${i}`, `remote${i}`));
		const { service, httpRequestService, apResolverService } = createService(users, []);
		httpRequestService.send
			.mockResolvedValueOnce({
				ok: true,
				json: async () => [],
			})
			.mockRejectedValueOnce(new Error('connect timeout'));

		await service.process();

		assert.strictEqual(httpRequestService.send.mock.calls.length, 2);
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

	test('bulk応答が大きすぎるときは個別取得へ分割する', async () => {
		const users = [
			remoteUser('local1', 'Alice', 'remote1'),
			remoteUser('local2', 'Bob', 'remote2'),
		];
		const { service, usersRepository, httpRequestService } = createService(users, []);
		const maxSizeError = Object.assign(new Error('content size over limit'), { type: 'max-size' });
		httpRequestService.send
			.mockResolvedValueOnce({
				ok: true,
				json: vi.fn().mockRejectedValue(maxSizeError),
			})
			.mockImplementation(async (_url, args) => {
				const [id] = JSON.parse((args as any).body).userIds;
				return {
					ok: true,
					json: async () => [{
						id,
						username: id === 'remote1' ? 'Alice' : 'Bob',
						createdAt: '2023-01-02T03:04:05.000Z',
					}],
				};
			});

		await service.process();

		assert.strictEqual(httpRequestService.send.mock.calls.length, 3);
		assert.strictEqual(usersRepository.update.mock.calls.length, 2);
	});

	test('連合が拒否されたホストへは照会しない', async () => {
		const user = remoteUser('local1', 'Alice', 'remote1');
		const { service, usersRepository, httpRequestService, apResolverService, utilityService } = createService([user], []);
		utilityService.isFederationAllowedHost.mockReturnValue(false);

		await service.process();

		assert.strictEqual(httpRequestService.send.mock.calls.length, 0);
		assert.strictEqual(apResolverService.createResolver.mock.calls.length, 0);
		assert.strictEqual(usersRepository.update.mock.calls.length, 0);
	});

	test('複数ホストの更新件数を合計する', async () => {
		const users = [
			remoteUser('local1', 'Alice', 'remote1', 'a.test'),
			remoteUser('local2', 'Bob', 'remote2', 'b.test'),
		];
		const { service, httpRequestService, logger } = createService(users, []);
		httpRequestService.send.mockImplementation(async (_url, args) => ({
			ok: true,
			json: async () => JSON.parse((args as any).body).userIds.map((id: string) => ({
				id,
				username: id === 'remote1' ? 'Alice' : 'Bob',
				createdAt: '2023-01-02T03:04:05.000Z',
			})),
		}));

		await service.process();

		assert.match(logger.succ.mock.calls[0][0], /updated=2/);
	});
});
