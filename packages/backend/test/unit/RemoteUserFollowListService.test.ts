/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Test } from '@nestjs/testing';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { mockDeep, mockReset } from 'vitest-mock-extended';
import type { MiRemoteUser } from '@/models/User.js';
import type { UsersRepository } from '@/models/_.js';
import { DI } from '@/di-symbols.js';
import { RemoteUserFollowListService } from '@/core/RemoteUserFollowListService.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { RemoteUserResolveService } from '@/core/RemoteUserResolveService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { LoggerService } from '@/core/LoggerService.js';

const targetUser = {
	id: 'target-on-this-server',
	username: 'ai',
	host: 'misskey.example',
	uri: 'https://misskey.example/users/remotetargetid',
} as MiRemoteUser;

function apiResponse(body: unknown) {
	return {
		json: vi.fn().mockResolvedValue(body),
	} as never;
}

describe('RemoteUserFollowListService', () => {
	let service: RemoteUserFollowListService;
	const httpRequestService = mockDeep<HttpRequestService>();
	const remoteUserResolveService = mockDeep<RemoteUserResolveService>();
	const userEntityService = mockDeep<UserEntityService>();
	const utilityService = mockDeep<UtilityService>();
	const usersRepository = mockDeep<UsersRepository>();
	const loggerService = mockDeep<LoggerService>();

	beforeEach(async () => {
		mockReset(httpRequestService);
		mockReset(remoteUserResolveService);
		mockReset(userEntityService);
		mockReset(utilityService);
		mockReset(usersRepository);
		mockReset(loggerService);

		loggerService.getLogger.mockReturnValue(mockDeep());
		utilityService.toPuny.mockImplementation(host => host.toLowerCase());
		utilityService.isFederationAllowedHost.mockReturnValue(true);
		usersRepository.findOneBy.mockResolvedValue(null);
		remoteUserResolveService.resolveUser.mockImplementation(async (username, host) => ({
			id: `resolved-${username}@${host}`,
			username,
			host,
		}) as MiRemoteUser);
		userEntityService.packMany.mockImplementation(async users => users.map(user => ({
			id: typeof user === 'string' ? user : user.id,
		})) as never);

		const module = await Test.createTestingModule({
			providers: [
				RemoteUserFollowListService,
				{ provide: DI.usersRepository, useValue: usersRepository },
				{ provide: HttpRequestService, useValue: httpRequestService },
				{ provide: RemoteUserResolveService, useValue: remoteUserResolveService },
				{ provide: UserEntityService, useValue: userEntityService },
				{ provide: UtilityService, useValue: utilityService },
				{ provide: LoggerService, useValue: loggerService },
			],
		}).useMocker(() => mockDeep()).compile();
		service = module.get(RemoteUserFollowListService);
	});

	test('following一覧では取得元サーバーのローカルユーザーを自サーバーのローカル扱いにしない', async () => {
		httpRequestService.send.mockResolvedValue(apiResponse([
			{
				id: 'remotefollowingid',
				createdAt: '2026-12-05T00:00:00.000Z',
				followee: {
					id: 'remote-user-id-on-origin',
					username: 'remoteLocal',
					host: null,
				},
			},
		]));

		const result = await service.fetch(targetUser, 'following', {
			limit: 20,
			untilId: 'cursorid',
		}, null);

		expect(httpRequestService.send).toHaveBeenCalledExactlyOnceWith(
			'https://misskey.example/api/users/following',
			expect.objectContaining({
				method: 'POST',
				body: JSON.stringify({
					userId: 'remotetargetid',
					limit: 20,
					untilId: 'cursorid',
				}),
			}),
		);
		expect(remoteUserResolveService.resolveUser).toHaveBeenCalledExactlyOnceWith('remoteLocal', 'misskey.example');
		expect(result).toHaveLength(1);
		expect(result?.[0]).toMatchObject({
			id: 'remotefollowingid',
			followerId: targetUser.id,
			followeeId: 'resolved-remoteLocal@misskey.example',
		});
		expect(result?.[0].followee?.id).toBe('resolved-remoteLocal@misskey.example');
		expect(result?.[0].follower).toBeUndefined();
	});

	test('followers一覧でもフォロワー側を解決し内外のIDを混ぜない', async () => {
		httpRequestService.send.mockResolvedValue(apiResponse([
			{
				id: 'remotefollowerrow',
				createdAt: '2026-12-05T00:00:00.000Z',
				follower: {
					id: 'their-local-id',
					username: 'remoteLocal',
					host: null,
				},
			},
		]));

		const result = await service.fetch(targetUser, 'followers', { limit: 10 }, null);

		expect(result?.[0]).toMatchObject({
			id: 'remotefollowerrow',
			followerId: 'resolved-remoteLocal@misskey.example',
			followeeId: targetUser.id,
		});
		expect(result?.[0].follower?.id).toBe('resolved-remoteLocal@misskey.example');
		expect(result?.[0].followee).toBeUndefined();
	});

	test('リモートAPIが失敗したらnullを返してフォールバックさせる', async () => {
		httpRequestService.send.mockRejectedValue(new Error('network error'));

		await expect(service.fetch(targetUser, 'following', { limit: 10 }, null)).resolves.toBeNull();
	});

	test('hostを持つユーザーはそのhostで解決する', async () => {
		httpRequestService.send.mockResolvedValue(apiResponse([
			{
				id: 'row',
				createdAt: '2026-12-05T00:00:00.000Z',
				followee: {
					username: 'elsewhere',
					host: 'other.example',
				},
			},
		]));

		await service.fetch(targetUser, 'following', { limit: 10 }, null);

		expect(remoteUserResolveService.resolveUser).toHaveBeenCalledExactlyOnceWith('elsewhere', 'other.example');
	});
});
