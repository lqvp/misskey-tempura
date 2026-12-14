/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { Redis } from 'ioredis';
import { describe, beforeAll, test, vi } from 'vitest';
import { loadConfig } from '@/config.js';
import { api, castAsError, post, role, signup } from '../utils.js';
import type * as misskey from 'misskey-js';

const waitForPushToTlOptions = { timeout: 3000, interval: 25 };

describe('Block', () => {
	// alice blocks bob
	let alice: misskey.entities.SignupResponse;
	let bob: misskey.entities.SignupResponse;
	let carol: misskey.entities.SignupResponse;

	beforeAll(async () => {
		alice = await signup({ username: 'alice' });
		bob = await signup({ username: 'bob' });
		carol = await signup({ username: 'carol' });
	}, 1000 * 60 * 2);

	test('Block作成', async () => {
		const res = await api('blocking/create', {
			userId: bob.id,
		}, alice);

		assert.strictEqual(res.status, 200);
	});

	test('ブロックされているユーザーをフォローできない', async () => {
		const res = await api('following/create', { userId: alice.id }, bob);

		assert.strictEqual(res.status, 400);
		assert.strictEqual(castAsError(res.body).error.id, 'c4ab57cc-4e41-45e9-bfd9-584f61e35ce0');
	});

	test('ブロックされているユーザーにリアクションできない', async () => {
		const note = await post(alice, { text: 'hello' });

		const res = await api('notes/reactions/create', { noteId: note.id, reaction: '👍' }, bob);

		assert.strictEqual(res.status, 400);
		assert.ok(res.body);
		assert.strictEqual(castAsError(res.body).error.id, '20ef5475-9f38-4e4c-bd33-de6d979498ec');
	});

	test('ブロックされているユーザーに返信できない', async () => {
		const note = await post(alice, { text: 'hello' });

		const res = await api('notes/create', { replyId: note.id, text: 'yo' }, bob);

		assert.strictEqual(res.status, 400);
		assert.ok(res.body);
		assert.strictEqual(castAsError(res.body).error.id, 'b390d7e1-8a5e-46ed-b625-06271cafd3d3');
	});

	test('ブロックされているユーザーのノートをRenoteできない', async () => {
		const note = await post(alice, { text: 'hello' });

		const res = await api('notes/create', { renoteId: note.id, text: 'yo' }, bob);

		assert.strictEqual(res.status, 400);
		assert.strictEqual(castAsError(res.body).error.id, 'b390d7e1-8a5e-46ed-b625-06271cafd3d3');
	});

	// TODO: ユーザーリストに入れられないテスト

	// TODO: ユーザーリストから除外されるテスト

	test('タイムライン(LTL)にブロックされているユーザーの投稿が含まれない', async () => {
		const aliceNote = await post(alice, { text: 'hi' });
		const bobNote = await post(bob, { text: 'hi' });
		const carolNote = await post(carol, { text: 'hi' });

		await vi.waitFor(async () => {
			const res = await api('notes/local-timeline', {}, bob);
			const body = res.body as misskey.entities.Note[];

			assert.strictEqual(res.status, 200);
			assert.strictEqual(Array.isArray(res.body), true);
			assert.strictEqual(body.some(note => note.id === aliceNote.id), false);
			assert.strictEqual(body.some(note => note.id === bobNote.id), true);
			assert.strictEqual(body.some(note => note.id === carolNote.id), true);
		}, waitForPushToTlOptions);
	});

	test('ブロック中でもブロックされた側のフォロー履歴が消えない', async () => {
		const blocker = await signup({ username: 'history_blocker' });
		const blockee = await signup({ username: 'history_blockee' });
		const historyRole = await role(alice, { name: 'canReadFollowHistory' }, {
			canReadFollowHistory: { useDefault: false, priority: 0, value: true },
		});
		assert.ok(historyRole.id);

		for (const user of [blocker, blockee]) {
			const assign = await api('admin/roles/assign', { userId: user.id, roleId: historyRole.id }, alice);
			assert.strictEqual(assign.status, 204);
		}

		const waitForFollowHistoryPolicy = async (user: misskey.entities.SignupResponse) => {
			for (let i = 0; i < 100; i++) {
				const me = await api('i', {}, user);
				if (me.status === 200 && (me.body as any).policies.canReadFollowHistory === true) return;
				await new Promise(resolve => setTimeout(resolve, 10));
			}
			assert.fail('timed out waiting for follow history policy');
		};
		await Promise.all([waitForFollowHistoryPolicy(blocker), waitForFollowHistoryPolicy(blockee)]);

		const blockRes = await api('blocking/create', { userId: blockee.id }, blocker);
		assert.strictEqual(blockRes.status, 200);

		// blocking cache のrefreshは非同期なので、被ブロックcacheへ反映されるまで待つ。
		const redis = new Redis(loadConfig().redis);
		try {
			let cacheRefreshed = false;
			for (let i = 0; i < 100; i++) {
				const cached = await redis.get(`kvcache:userBlocked:${blockee.id}`);
				if (cached != null && JSON.parse(cached).includes(blocker.id)) {
					cacheRefreshed = true;
					break;
				}
				await new Promise(resolve => setTimeout(resolve, 10));
			}
			assert.strictEqual(cacheRefreshed, true);
		} finally {
			redis.disconnect();
		}

		const blockedHistory = await api('following/history', { type: 'wasBlocked', limit: 10 }, blockee);
		assert.strictEqual(blockedHistory.status, 200);
		assert.strictEqual((blockedHistory.body as any[]).some(history =>
			history.type === 'wasBlocked' && history.fromUser?.id === blocker.id && history.toUser?.id === blockee.id,
		), true);

		const unblockRes = await api('blocking/delete', { userId: blockee.id }, blocker);
		assert.strictEqual(unblockRes.status, 200);

		const unblockedHistory = await api('following/history', { type: 'wasUnBlocked', limit: 10 }, blockee);
		assert.strictEqual(unblockedHistory.status, 200);
		assert.strictEqual((unblockedHistory.body as any[]).some(history =>
			history.type === 'wasUnBlocked' && history.fromUser?.id === blocker.id && history.toUser?.id === blockee.id,
		), true);
	});
});
