/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, test } from 'vitest';
import { MiBubbleGameRecord, MiReversiGame } from '@/models/_.js';
import { api, castAsError, channel, clip, initTestDb, page, play, post, relativeFetch, role, signup, uploadFile, userList } from '../utils.js';
import type * as misskey from 'misskey-js';

// ページ・クリップ・チャンネル・ハッシュタグなどの参照系 endpoint が、
// endpoint ごとの匿名公開フラグで未ログイン応答だけを制御できることを確認する。
describe('anonymous content endpoint access flags', () => {
	let admin: misskey.entities.SignupResponse;
	let alice: misskey.entities.SignupResponse;
	let bob: misskey.entities.SignupResponse;
	let pageId: string;
	let clipId: string;
	let channelId: string;
	let flashId: string;
	let galleryPostId: string;
	let listId: string;
	let roleId: string;
	let gameId: string;
	const suffix = randomUUID().replaceAll('-', '').slice(0, 10);
	const tag = `ctag${suffix}`;
	const pageName = `cpage${suffix}`;
	const flashTitle = `cflash${suffix}`;
	const channelName = `cchannel${suffix}`;

	const apiAny = async (endpoint: string, params: Record<string, unknown>, user?: misskey.entities.SignupResponse) => {
		return await api(endpoint as any, params as any, user as any) as any;
	};

	const setFlag = async (flag: string, value: boolean) => {
		const res = await api('admin/update-meta', { [flag]: value } as any, admin);
		assert.strictEqual(res.status, 204);
	};

	const withFlag = async <T>(flag: string, fn: () => Promise<T>): Promise<T> => {
		await setFlag(flag, true);
		try {
			return await fn();
		} finally {
			await setFlag(flag, false);
		}
	};

	const expectListFlag = async (args: {
		flag: string;
		endpoint: string;
		params?: Record<string, unknown>;
		assertOn: (body: any[]) => void;
	}) => {
		const off = await apiAny(args.endpoint, args.params ?? {});
		assert.strictEqual(off.status, 200, JSON.stringify(off.body));
		assert.deepStrictEqual(off.body, []);

		await withFlag(args.flag, async () => {
			const on = await apiAny(args.endpoint, args.params ?? {});
			assert.strictEqual(on.status, 200, JSON.stringify(on.body));
			args.assertOn(on.body);
		});

		const authedOff = await apiAny(args.endpoint, args.params ?? {}, alice);
		assert.strictEqual(authedOff.status, 200, JSON.stringify(authedOff.body));
		args.assertOn(authedOff.body);
	};

	const expectDetailFlag = async (args: {
		flag: string;
		endpoint: string;
		params: Record<string, unknown>;
		errorCode: string;
		assertOn: (body: any) => void;
	}) => {
		const off = await apiAny(args.endpoint, args.params);
		assert.strictEqual(off.status, 400, JSON.stringify(off.body));
		assert.strictEqual(castAsError(off.body).error.code, args.errorCode);

		await withFlag(args.flag, async () => {
			const on = await apiAny(args.endpoint, args.params);
			assert.strictEqual(on.status, 200, JSON.stringify(on.body));
			args.assertOn(on.body);
		});

		const authedOff = await apiAny(args.endpoint, args.params, alice);
		assert.strictEqual(authedOff.status, 200, JSON.stringify(authedOff.body));
		args.assertOn(authedOff.body);
	};

	const aidx = (noise: string) => {
		const time = (Date.now() - 946684800000).toString(36).padStart(8, '0').slice(-8);
		return `${time}${noise.padEnd(8, '0').slice(0, 8)}`;
	};

	beforeAll(async () => {
		const db = await initTestDb(true);
		admin = await signup({ username: `admin_${suffix}` });
		await api('admin/update-meta', { ugcVisibilityForVisitor: 'all' }, admin);
		alice = await signup({ username: `alice_${suffix}` });
		bob = await signup({ username: `bob_${suffix}` });

		await post(alice, { text: `content flag hashtag #${tag}` });
		await post(bob, { text: `content flag hashtag #${tag}` });
		await api('i/update', { description: `content flag user #${tag}` }, alice);

		const createdPage = await page(admin, { name: pageName, title: pageName });
		pageId = createdPage.id;
		const pageLike = await api('pages/like', { pageId }, alice);
		assert.strictEqual(pageLike.status, 204, JSON.stringify(pageLike.body));

		const createdClip = await clip(alice, { name: `cclip${suffix}` });
		clipId = createdClip.id;
		const clipNote = await post(alice, { text: `clip note ${suffix}` });
		const addClipNote = await api('clips/add-note', { clipId, noteId: clipNote.id }, alice);
		assert.strictEqual(addClipNote.status, 204, JSON.stringify(addClipNote.body));

		const createdChannel = await channel(alice, { name: channelName });
		channelId = createdChannel.id;
		await post(alice, { channelId, text: `channel note ${suffix}` });

		const createdFlash = await play(alice, { title: flashTitle, summary: flashTitle });
		flashId = createdFlash.id;

		const file = await uploadFile(alice);
		assert.strictEqual(file.status, 200, JSON.stringify(file.body));
		assert.ok(file.body);
		const galleryPost = await api('gallery/posts/create', {
			title: `cgallery${suffix}`,
			fileIds: [file.body.id],
		}, alice);
		assert.strictEqual(galleryPost.status, 200, JSON.stringify(galleryPost.body));
		galleryPostId = galleryPost.body.id;

		const createdList = await userList(alice, { name: `clist${suffix}` });
		listId = createdList.id;
		const updatedList = await api('users/lists/update', { listId, isPublic: true }, alice);
		assert.strictEqual(updatedList.status, 200, JSON.stringify(updatedList.body));
		const pushed = await api('users/lists/push', { listId, userId: bob.id }, alice);
		assert.strictEqual(pushed.status, 204, JSON.stringify(pushed.body));

		const target = await post(bob, { text: `reply target ${suffix}` });
		await post(alice, { replyId: target.id, text: `reply ${suffix}` });

		const createdRole = await role(admin, {
			name: `crole${suffix}`,
			isPublic: true,
			isExplorable: true,
		});
		roleId = createdRole.id;
		const assigned = await api('admin/roles/assign', { roleId, userId: alice.id }, admin);
		assert.strictEqual(assigned.status, 204, JSON.stringify(assigned.body));

		gameId = aidx('game');
		await db.getRepository(MiReversiGame).insert({
			id: gameId,
			startedAt: new Date(),
			user1Id: alice.id,
			user2Id: bob.id,
			isStarted: true,
			map: Array.from({ length: 8 }, () => '--------'),
			bw: 'random',
		} as MiReversiGame);
		await db.getRepository(MiBubbleGameRecord).insert({
			id: aidx('bubble'),
			userId: alice.id,
			seededAt: new Date(),
			seed: `seed${suffix}`,
			gameVersion: 1,
			gameMode: 'normal',
			score: 123,
		} as MiBubbleGameRecord);
		await db.destroy();
	}, 1000 * 60 * 2);

	test('hashtags/search はフラグが off なら匿名へ空を返し、on なら検索できる', async () => {
		await expectListFlag({
			flag: 'allowAnonymousHashtagSearch',
			endpoint: 'hashtags/search',
			params: { query: tag, limit: 10 },
			assertOn: body => assert.ok(body.includes(tag)),
		});
	});

	test('hashtags/show はフラグが off なら匿名へ not found、on なら返す', async () => {
		const off = await apiAny('hashtags/show', { tag });
		assert.strictEqual(off.status, 400, JSON.stringify(off.body));
		assert.strictEqual(castAsError(off.body).error.code, 'NO_SUCH_HASHTAG');

		await withFlag('allowAnonymousHashtagShow', async () => {
			let on;
			for (let i = 0; i < 50; i++) {
				on = await apiAny('hashtags/show', { tag });
				if (on.status === 200) break;
				await new Promise(resolve => setTimeout(resolve, 100));
			}
			assert.strictEqual(on.status, 200, JSON.stringify(on.body));
			assert.strictEqual(on.body.tag, tag);
		});

		const authedOff = await apiAny('hashtags/show', { tag }, alice);
		assert.strictEqual(authedOff.status, 200, JSON.stringify(authedOff.body));
		assert.strictEqual(authedOff.body.tag, tag);
	});

	test('hashtags/trend はフラグが off なら匿名へ空を返し、on なら返す', async () => {
		const off = await apiAny('hashtags/trend', {});
		assert.deepStrictEqual(off.body, []);

		await withFlag('allowAnonymousHashtagTrend', async () => {
			let found = false;
			for (let i = 0; i < 50; i++) {
				const on = await apiAny('hashtags/trend', {});
				assert.strictEqual(on.status, 200, JSON.stringify(on.body));
				if (on.body.some((item: any) => item.tag === tag)) {
					found = true;
					break;
				}
				await new Promise(resolve => setTimeout(resolve, 100));
			}
			assert.ok(found, `trend should include ${tag}`);
		});
	});

	test('hashtags/users はフラグが off なら匿名へ空を返し、on なら返す', async () => {
		await expectListFlag({
			flag: 'allowAnonymousHashtagUsers',
			endpoint: 'hashtags/users',
			params: { tag, sort: '-follower', limit: 10 },
			assertOn: body => assert.ok(body.some(user => user.id === alice.id)),
		});
	});

	test('hashtags/list はフラグが off なら匿名へ空を返し、on なら返す', async () => {
		await expectListFlag({
			flag: 'allowAnonymousHashtagList',
			endpoint: 'hashtags/list',
			params: { sort: '+mentionedUsers', limit: 100 },
			assertOn: body => assert.ok(body.some(item => item.tag === tag)),
		});
	});

	test('pages/show はフラグが off なら匿名へ not found、on なら返す', async () => {
		await expectDetailFlag({
			flag: 'allowAnonymousPagesShow',
			endpoint: 'pages/show',
			params: { pageId },
			errorCode: 'NO_SUCH_PAGE',
			assertOn: body => assert.strictEqual(body.id, pageId),
		});
	});

	test('pages/featured はフラグが off なら匿名へ空を返し、on なら返す', async () => {
		await expectListFlag({
			flag: 'allowAnonymousPagesFeatured',
			endpoint: 'pages/featured',
			assertOn: body => assert.ok(body.some(item => item.id === pageId)),
		});
	});

	test('clips/show はフラグが off なら匿名へ not found、on なら返す', async () => {
		await expectDetailFlag({
			flag: 'allowAnonymousClipsShow',
			endpoint: 'clips/show',
			params: { clipId },
			errorCode: 'NO_SUCH_CLIP',
			assertOn: body => assert.strictEqual(body.id, clipId),
		});
	});

	test('clips/notes はフラグが off なら匿名へ not found、on なら返す', async () => {
		await expectDetailFlag({
			flag: 'allowAnonymousClipsNotes',
			endpoint: 'clips/notes',
			params: { clipId },
			errorCode: 'NO_SUCH_CLIP',
			assertOn: body => assert.strictEqual(body.length, 1),
		});
	});

	test('channels/show はフラグが off なら匿名へ not found、on なら返す', async () => {
		await expectDetailFlag({
			flag: 'allowAnonymousChannelsShow',
			endpoint: 'channels/show',
			params: { channelId },
			errorCode: 'NO_SUCH_CHANNEL',
			assertOn: body => assert.strictEqual(body.id, channelId),
		});
	});

	test('channels/search はフラグが off なら匿名へ空を返し、on なら返す', async () => {
		await expectListFlag({
			flag: 'allowAnonymousChannelsSearch',
			endpoint: 'channels/search',
			params: { query: channelName, limit: 10 },
			assertOn: body => assert.ok(body.some(item => item.id === channelId)),
		});
	});

	test('channels/featured はフラグが off なら匿名へ空を返し、on なら返す', async () => {
		await expectListFlag({
			flag: 'allowAnonymousChannelsFeatured',
			endpoint: 'channels/featured',
			assertOn: body => assert.ok(body.some(item => item.id === channelId)),
		});
	});

	test('flash/show はフラグが off なら匿名へ not found、on なら返す', async () => {
		await expectDetailFlag({
			flag: 'allowAnonymousFlashShow',
			endpoint: 'flash/show',
			params: { flashId },
			errorCode: 'NO_SUCH_FLASH',
			assertOn: body => assert.strictEqual(body.id, flashId),
		});
	});

	test('flash/search はフラグが off なら匿名へ空を返し、on なら返す', async () => {
		await expectListFlag({
			flag: 'allowAnonymousFlashSearch',
			endpoint: 'flash/search',
			params: { query: flashTitle, limit: 10 },
			assertOn: body => assert.ok(body.some(item => item.id === flashId)),
		});
	});

	test('gallery/posts/show はフラグが off なら匿名へ not found、on なら返す', async () => {
		await expectDetailFlag({
			flag: 'allowAnonymousGalleryPostsShow',
			endpoint: 'gallery/posts/show',
			params: { postId: galleryPostId },
			errorCode: 'NO_SUCH_POST',
			assertOn: body => assert.strictEqual(body.id, galleryPostId),
		});
	});

	test('users/lists/show はフラグが off なら匿名へ not found、on なら返す', async () => {
		await expectDetailFlag({
			flag: 'allowAnonymousUserListsShow',
			endpoint: 'users/lists/show',
			params: { listId },
			errorCode: 'NO_SUCH_LIST',
			assertOn: body => assert.strictEqual(body.id, listId),
		});
	});

	test('users/lists/get-memberships はフラグが off なら匿名へ空を返し、on なら返す', async () => {
		await expectListFlag({
			flag: 'allowAnonymousUserListMemberships',
			endpoint: 'users/lists/get-memberships',
			params: { listId },
			assertOn: body => assert.ok(body.some(item => item.userId === bob.id)),
		});
	});

	test('users/get-frequently-replied-users はフラグが off なら匿名へ空を返し、on なら返す', async () => {
		await expectListFlag({
			flag: 'allowAnonymousFrequentlyRepliedUsers',
			endpoint: 'users/get-frequently-replied-users',
			params: { userId: alice.id },
			assertOn: body => assert.ok(body.some(item => item.user.id === bob.id)),
		});
	});

	test('reversi/games はフラグが off なら匿名へ空を返し、on なら返す', async () => {
		await expectListFlag({
			flag: 'allowAnonymousReversiGames',
			endpoint: 'reversi/games',
			assertOn: body => assert.ok(body.some(item => item.id === gameId)),
		});
	});

	test('reversi/show-game はフラグが off なら匿名へ not found、on なら返す', async () => {
		await expectDetailFlag({
			flag: 'allowAnonymousReversiShowGame',
			endpoint: 'reversi/show-game',
			params: { gameId },
			errorCode: 'NO_SUCH_GAME',
			assertOn: body => assert.strictEqual(body.id, gameId),
		});
	});

	test('bubble-game/ranking はフラグが off なら匿名へ空を返し、on なら返す', async () => {
		await expectListFlag({
			flag: 'allowAnonymousBubbleGameRanking',
			endpoint: 'bubble-game/ranking',
			params: { gameMode: 'normal' },
			assertOn: body => assert.ok(body.some(item => item.user?.id === alice.id)),
		});
	});

	test('キャッシュ可能な一覧の匿名 GET は no-store を返す', async () => {
		for (const path of ['api/bubble-game/ranking?gameMode=normal', 'api/hashtags/trend']) {
			const res = await relativeFetch(path);
			assert.strictEqual(res.status, 200, `${path}: status=${res.status}`);
			assert.strictEqual(res.headers.get('cache-control'), 'no-store', `${path}: cache-control=${res.headers.get('cache-control')}`);
		}
	});

	test('roles/show はフラグが off なら匿名へ not found、on なら返す', async () => {
		await expectDetailFlag({
			flag: 'allowAnonymousRoleShow',
			endpoint: 'roles/show',
			params: { roleId },
			errorCode: 'NO_SUCH_ROLE',
			assertOn: body => assert.strictEqual(body.id, roleId),
		});
	});

	test('roles/users はフラグが off なら匿名へ空を返し、on なら返す', async () => {
		await expectListFlag({
			flag: 'allowAnonymousRoleUsers',
			endpoint: 'roles/users',
			params: { roleId },
			assertOn: body => assert.ok(body.some(item => item.user.id === alice.id)),
		});
	});
});
