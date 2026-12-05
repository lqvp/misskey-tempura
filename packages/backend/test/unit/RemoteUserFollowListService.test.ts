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
import { RemoteUserFollowListService } from '@tempura/backend/core/RemoteUserFollowListService.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { RemoteUserResolveService } from '@/core/RemoteUserResolveService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { ApResolverService } from '@/core/activitypub/ApResolverService.js';
import { ApPersonService } from '@/core/activitypub/models/ApPersonService.js';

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

function apiCursor(rowId: string) {
	return Buffer.from(JSON.stringify({ v: 1, t: 'api', r: rowId }), 'utf8').toString('hex');
}

describe('RemoteUserFollowListService', () => {
	let service: RemoteUserFollowListService;
	const httpRequestService = mockDeep<HttpRequestService>();
	const remoteUserResolveService = mockDeep<RemoteUserResolveService>();
	const userEntityService = mockDeep<UserEntityService>();
	const utilityService = mockDeep<UtilityService>();
	const usersRepository = mockDeep<UsersRepository>();
	const loggerService = mockDeep<LoggerService>();
	const apResolverService = mockDeep<ApResolverService>();
	const apPersonService = mockDeep<ApPersonService>();

	beforeEach(async () => {
		mockReset(httpRequestService);
		mockReset(remoteUserResolveService);
		mockReset(userEntityService);
		mockReset(utilityService);
		mockReset(usersRepository);
		mockReset(loggerService);
		mockReset(apResolverService);
		mockReset(apPersonService);

		loggerService.getLogger.mockReturnValue(mockDeep());
		utilityService.toPuny.mockImplementation(host => host.toLowerCase());
		utilityService.isFederationAllowedHost.mockReturnValue(true);
		usersRepository.findOneBy.mockResolvedValue(null);
		apResolverService.createResolver.mockRejectedValue(new Error('AP unavailable'));
		apPersonService.resolvePerson.mockImplementation(async uri => ({
			id: `resolved-${uri.split('/').pop()}`,
			username: uri.split('/').pop(),
			host: new URL(uri).host,
			uri,
		}) as MiRemoteUser);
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
				{ provide: ApResolverService, useValue: apResolverService },
				{ provide: ApPersonService, useValue: apPersonService },
			],
		}).useMocker(() => mockDeep()).compile();
		service = module.get(RemoteUserFollowListService);
	});

	function setupApResolver(firstItems: string[], secondItems: string[]) {
		const collectionUrl = `${targetUser.uri}/following`;
		const firstPageUrl = `${collectionUrl}?page=true`;
		const secondPageUrl = `${collectionUrl}?page=true&cursor=cursor1`;
		const resolveCalls: string[] = [];

		apResolverService.createResolver.mockImplementation(async () => {
			const resolve = vi.fn(async (value: unknown) => {
				if (typeof value !== 'string') return value;
				resolveCalls.push(value);

				if (value === targetUser.uri) {
					return {
						type: 'Person',
						id: targetUser.uri,
						following: collectionUrl,
					};
				}
				if (value === firstPageUrl) {
					return {
						type: 'OrderedCollectionPage',
						id: firstPageUrl,
						orderedItems: firstItems,
						next: secondPageUrl,
					};
				}
				if (value === secondPageUrl) {
					return {
						type: 'OrderedCollectionPage',
						id: secondPageUrl,
						orderedItems: secondItems,
					};
				}
				throw new Error(`unexpected AP fetch: ${value}`);
			});

			return {
				resolve,
				resolveCollection: vi.fn(async () => ({
					type: 'OrderedCollection',
					id: collectionUrl,
					totalItems: firstItems.length + secondItems.length,
					first: firstPageUrl,
				})),
			} as never;
		});

		return { collectionUrl, firstPageUrl, secondPageUrl, resolveCalls };
	}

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
			untilId: apiCursor('cursorid'),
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
			expect.objectContaining({
				throwErrorWhenResponseNotOk: false,
			}),
		);
		expect(remoteUserResolveService.resolveUser).toHaveBeenCalledExactlyOnceWith('remoteLocal', 'misskey.example');
		expect(result).toHaveLength(1);
		expect(result?.[0]).toMatchObject({
			id: apiCursor('remotefollowingid'),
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
			id: apiCursor('remotefollowerrow'),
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

	test('Misskey APIが使えない場合はActivityPub collectionから複数ページ取得する', async () => {
		httpRequestService.send.mockResolvedValue(apiResponse({
			error: { code: 'CREDENTIAL_REQUIRED' },
		}));
		const firstItems = Array.from({ length: 10 }, (_, i) => `https://misskey.example/users/ffee${i}`);
		const secondItems = Array.from({ length: 10 }, (_, i) => `https://misskey.example/users/ffee${i + 10}`);
		const ap = setupApResolver(firstItems, secondItems);

		const result = await service.fetch(targetUser, 'following', { limit: 12 }, null);

		expect(result).toHaveLength(12);
		expect(ap.resolveCalls).toEqual([
			targetUser.uri,
			ap.firstPageUrl,
			ap.secondPageUrl,
		]);
		expect(apPersonService.resolvePerson).toHaveBeenCalledWith(firstItems[0]);
		expect(result?.[0]).toMatchObject({
			followerId: targetUser.id,
			followeeId: 'resolved-ffee0',
		});
		expect(result?.[0].followee?.id).toBe('resolved-ffee0');
		expect(result?.[0].id).toMatch(/^[a-zA-Z0-9]+$/);
		expect(result!.every((entry, index, entries) => index === 0 || entries[index - 1].id > entry.id)).toBe(true);
	});

	test('ActivityPub collectionの疑似cursorから次の一覧を再開できる', async () => {
		httpRequestService.send.mockResolvedValue(apiResponse({
			error: { code: 'CREDENTIAL_REQUIRED' },
		}));
		const firstItems = Array.from({ length: 10 }, (_, i) => `https://misskey.example/users/ffee${i}`);
		const secondItems = Array.from({ length: 10 }, (_, i) => `https://misskey.example/users/ffee${i + 10}`);
		setupApResolver(firstItems, secondItems);

		const firstPage = await service.fetch(targetUser, 'following', { limit: 10 }, null);
		const cursor = firstPage?.at(-1)?.id;
		expect(cursor).toBeDefined();

		const secondPage = await service.fetch(targetUser, 'following', { limit: 10, untilId: cursor }, null);

		expect(secondPage).toHaveLength(10);
		expect(secondPage?.[0]).toMatchObject({
			followerId: targetUser.id,
			followeeId: 'resolved-ffee10',
		});
		expect(secondPage![0].id < cursor!).toBe(true);
		expect(httpRequestService.send).toHaveBeenCalledTimes(1);
	});

	test('管理者が連合を拒否したサーバーへはリモート一覧を取得しにいかない', async () => {
		utilityService.isFederationAllowedHost.mockReturnValue(false);

		await expect(service.fetch(targetUser, 'following', { limit: 10 }, null)).resolves.toBeNull();
		expect(httpRequestService.send).not.toHaveBeenCalled();
		expect(apResolverService.createResolver).not.toHaveBeenCalled();
	});

	test('リモートAPIが要求件数を超えて返しても超過分を解決しない', async () => {
		httpRequestService.send.mockResolvedValue(apiResponse([
			...Array.from({ length: 3 }, (_, i) => ({
				id: `invalid${i}`,
				createdAt: '2026-12-05T00:00:00.000Z',
				followee: { host: null },
			})),
			...Array.from({ length: 3 }, (_, i) => ({
				id: `row${i}`,
				createdAt: '2026-12-05T00:00:00.000Z',
				followee: {
					username: `user${i}`,
					host: null,
				},
			})),
		]));

		const result = await service.fetch(targetUser, 'following', { limit: 2 }, null);

		expect(result).toHaveLength(2);
		expect(remoteUserResolveService.resolveUser).toHaveBeenCalledTimes(2);
	});

	test('ActivityPubでは新規方向や日付条件をローカル側の部分集合へフォールバックする', async () => {
		httpRequestService.send.mockResolvedValue(apiResponse({
			error: { code: 'CREDENTIAL_REQUIRED' },
		}));

		await expect(service.fetch(targetUser, 'following', { limit: 10, sinceId: 'abc' }, null)).resolves.toBeNull();
		await expect(service.fetch(targetUser, 'following', { limit: 10, untilDate: Date.now() }, null)).resolves.toBeNull();
		expect(apResolverService.createResolver).not.toHaveBeenCalled();
	});

	test('ページ分割されていないActivityPub collectionもインライン項目から取得できる', async () => {
		httpRequestService.send.mockResolvedValue(apiResponse({
			error: { code: 'CREDENTIAL_REQUIRED' },
		}));
		const collectionUrl = `${targetUser.uri}/following`;
		const items = Array.from({ length: 12 }, (_, i) => `https://misskey.example/users/ffee${i}`);
		apResolverService.createResolver.mockImplementation(async () => ({
			resolve: vi.fn(async (value: unknown) => {
				if (value === targetUser.uri) {
					return {
						type: 'Person',
						id: targetUser.uri,
						following: collectionUrl,
					};
				}
				throw new Error(`unexpected AP fetch: ${String(value)}`);
			}),
			resolveCollection: vi.fn(async () => ({
				type: 'OrderedCollection',
				id: collectionUrl,
				totalItems: items.length,
				orderedItems: items,
			})),
		}) as never);

		const firstPage = await service.fetch(targetUser, 'following', { limit: 10 }, null);
		expect(firstPage).toHaveLength(10);
		expect(firstPage?.[0].followeeId).toBe('resolved-ffee0');

		const secondPage = await service.fetch(targetUser, 'following', { limit: 10, untilId: firstPage?.at(-1)?.id }, null);
		expect(secondPage).toHaveLength(2);
		expect(secondPage?.map(entry => entry.followeeId)).toEqual(['resolved-ffee10', 'resolved-ffee11']);
	});

	test('ローカルfallbackのIDはremote cursorとして扱わずローカル検索へ戻す', async () => {
		await expect(service.fetch(targetUser, 'following', { limit: 10, untilId: 'localrowid' }, null)).resolves.toBeNull();
		expect(httpRequestService.send).not.toHaveBeenCalled();
		expect(apResolverService.createResolver).not.toHaveBeenCalled();
	});

	test('remote API cursorの継続に失敗したらlocal fallbackへ混ぜずに打ち切る', async () => {
		httpRequestService.send.mockRejectedValue(new Error('network error'));

		await expect(service.fetch(targetUser, 'following', { limit: 10, untilId: apiCursor('remotecursor') }, null)).resolves.toEqual([]);
		expect(apResolverService.createResolver).not.toHaveBeenCalled();
	});

	test('firstがIDを持たない埋め込みページでもActivityPub collectionを取得できる', async () => {
		httpRequestService.send.mockResolvedValue(apiResponse({
			error: { code: 'CREDENTIAL_REQUIRED' },
		}));
		const collectionUrl = `${targetUser.uri}/following`;
		const items = Array.from({ length: 12 }, (_, i) => `https://misskey.example/users/ffee${i}`);
		apResolverService.createResolver.mockImplementation(async () => ({
			resolve: vi.fn(async (value: unknown) => {
				if (value === targetUser.uri) {
					return {
						type: 'Person',
						id: targetUser.uri,
						following: collectionUrl,
					};
				}
				throw new Error(`unexpected AP fetch: ${String(value)}`);
			}),
			resolveCollection: vi.fn(async () => ({
				type: 'OrderedCollection',
				id: collectionUrl,
				totalItems: items.length,
				first: {
					type: 'OrderedCollectionPage',
					orderedItems: items,
				},
			})),
		}) as never);

		const firstPage = await service.fetch(targetUser, 'following', { limit: 10 }, null);
		expect(firstPage).toHaveLength(10);
		expect(firstPage?.[0].followeeId).toBe('resolved-ffee0');

		const secondPage = await service.fetch(targetUser, 'following', { limit: 10, untilId: firstPage?.at(-1)?.id }, null);
		expect(secondPage).toHaveLength(2);
		expect(secondPage?.map(entry => entry.followeeId)).toEqual(['resolved-ffee10', 'resolved-ffee11']);
	});

	test('古い順の初回取得を表す0はremote APIへそのまま委譲できる', async () => {
		httpRequestService.send.mockResolvedValue(apiResponse([
			{
				id: 'row',
				createdAt: '2026-12-05T00:00:00.000Z',
				followee: {
					username: 'elsewhere',
					host: null,
				},
			},
		]));

		const result = await service.fetch(targetUser, 'following', { limit: 10, sinceId: '0' }, null);

		expect(result).toHaveLength(1);
		expect(httpRequestService.send).toHaveBeenCalledWith(
			'https://misskey.example/api/users/following',
			expect.objectContaining({
				body: JSON.stringify({ userId: 'remotetargetid', limit: 10, sinceId: '0' }),
			}),
			expect.anything(),
		);
	});

	test('連合制限で全件除外されたremote API応答はfallbackへ戻す', async () => {
		utilityService.isFederationAllowedHost.mockImplementation(host => host === 'misskey.example');
		httpRequestService.send.mockResolvedValue(apiResponse([
			{
				id: 'row',
				createdAt: '2026-12-05T00:00:00.000Z',
				followee: {
					username: 'blocked',
					host: 'blocked.example',
				},
			},
		]));

		await expect(service.fetch(targetUser, 'following', { limit: 10 }, null)).resolves.toBeNull();
	});
});
