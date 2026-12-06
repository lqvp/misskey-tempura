/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { describe, beforeAll, test } from 'vitest';
import { setTimeout } from 'node:timers/promises';
import * as Redis from 'ioredis';
import { api, castAsError, initTestDb, post, signup, uploadFile } from '../utils.js';
import { loadConfig } from '@/config.js';
import { MiRelay } from '@/models/Relay.js';
import { genAidx } from '@/misc/id/aidx.js';
import type * as misskey from 'misskey-js';

describe('CustomTimeline', () => {
	let alice: misskey.entities.SignupResponse;
	let db: Awaited<ReturnType<typeof initTestDb>>;
	let bob: misskey.entities.SignupResponse;
	let root: misskey.entities.SignupResponse;

	beforeAll(async () => {
		db = await initTestDb(true);
		root = await signup({ username: 'root' });
		alice = await signup({ username: 'alice' });
		bob = await signup({ username: 'bob' });
	}, 1000 * 60 * 2);

	test('受信元がなければエラー', async () => {
		const res = await api('notes/custom-timeline', {}, alice);
		assert.strictEqual(res.status, 400);
		assert.strictEqual(castAsError(res.body as unknown as Record<string, unknown>).error.code, 'NO_SOURCES');
		assert.strictEqual(castAsError(res.body as unknown as Record<string, unknown>).error.id, '8d57e9d5-b775-43c9-a820-10f28eeeb082');
	});

	test('ローカル受信元とキーワード条件で絞り込める', async () => {
		const apple = await post(alice, { text: 'custom-timeline apple' });
		const banana = await post(alice, { text: 'custom-timeline banana' });

		const included = await api('notes/custom-timeline', {
			useLocal: true,
			includeKeywords: ['apple'],
		}, alice);
		assert.strictEqual(included.status, 200);
		assert.ok(included.body.some((note: misskey.entities.Note) => note.id === apple.id));
		assert.ok(!included.body.some((note: misskey.entities.Note) => note.id === banana.id));

		const excluded = await api('notes/custom-timeline', {
			useLocal: true,
			excludeKeywords: ['apple'],
		}, alice);
		assert.strictEqual(excluded.status, 200);
		assert.ok(!excluded.body.some((note: misskey.entities.Note) => note.id === apple.id));
		assert.ok(excluded.body.some((note: misskey.entities.Note) => note.id === banana.id));
	});

	test('ユーザーと投稿種別で絞り込める', async () => {
		const bobNote = await post(bob, { text: 'custom-timeline type-filter target' });
		const aliceNormal = await post(alice, { text: 'custom-timeline type-filter normal' });
		const aliceRenote = await post(alice, { renoteId: bobNote.id });
		const aliceCwQuote = await post(alice, { renoteId: bobNote.id, cw: 'custom-timeline type-filter cw quote' });
		const aliceReply = await post(alice, { text: 'custom-timeline type-filter reply', replyId: bobNote.id });
		const uploaded = await uploadFile(alice);
		assert.ok(uploaded.body);
		const aliceFile = await post(alice, { text: 'custom-timeline type-filter file', fileIds: [uploaded.body.id] });

		const userRes = await api('notes/custom-timeline', {
			useLocal: true,
			userIds: [alice.id],
		}, alice);
		assert.strictEqual(userRes.status, 200);
		assert.ok(userRes.body.some((note: misskey.entities.Note) => note.id === aliceNormal.id));
		assert.ok(!userRes.body.some((note: misskey.entities.Note) => note.id === bobNote.id));
		assert.ok(!userRes.body.some((note: misskey.entities.Note) => note.id === aliceReply.id));

		const renoteRes = await api('notes/custom-timeline', {
			useLocal: true,
			userIds: [alice.id],
			renoteFilter: 'only',
		}, alice);
		assert.strictEqual(renoteRes.status, 200);
		assert.ok(renoteRes.body.some((note: misskey.entities.Note) => note.id === aliceRenote.id));
		assert.ok(!renoteRes.body.some((note: misskey.entities.Note) => note.id === aliceNormal.id));
		assert.ok(!renoteRes.body.some((note: misskey.entities.Note) => note.id === aliceReply.id));
		assert.ok(!renoteRes.body.some((note: misskey.entities.Note) => note.id === aliceCwQuote.id));

		const renoteExcludeRes = await api('notes/custom-timeline', {
			useLocal: true,
			userIds: [alice.id],
			renoteFilter: 'exclude',
		}, alice);
		assert.strictEqual(renoteExcludeRes.status, 200);
		assert.ok(renoteExcludeRes.body.some((note: misskey.entities.Note) => note.id === aliceNormal.id));
		assert.ok(!renoteExcludeRes.body.some((note: misskey.entities.Note) => note.id === aliceRenote.id));
		assert.ok(renoteExcludeRes.body.some((note: misskey.entities.Note) => note.id === aliceCwQuote.id));

		const replyRes = await api('notes/custom-timeline', {
			useLocal: true,
			replyFilter: 'only',
		}, alice);
		assert.strictEqual(replyRes.status, 200);
		assert.ok(replyRes.body.some((note: misskey.entities.Note) => note.id === aliceReply.id));
		assert.ok(!replyRes.body.some((note: misskey.entities.Note) => note.id === aliceNormal.id));

		const fileOnlyRes = await api('notes/custom-timeline', {
			useLocal: true,
			fileFilter: 'only',
		}, alice);
		assert.strictEqual(fileOnlyRes.status, 200);
		assert.ok(fileOnlyRes.body.some((note: misskey.entities.Note) => note.id === aliceFile.id));
		assert.ok(!fileOnlyRes.body.some((note: misskey.entities.Note) => note.id === aliceNormal.id));

		const fileExcludeRes = await api('notes/custom-timeline', {
			useLocal: true,
			fileFilter: 'exclude',
		}, alice);
		assert.strictEqual(fileExcludeRes.status, 200);
		assert.ok(fileExcludeRes.body.some((note: misskey.entities.Note) => note.id === aliceNormal.id));
		assert.ok(!fileExcludeRes.body.some((note: misskey.entities.Note) => note.id === aliceFile.id));
	});

	test('追加の投稿種別と公開範囲で絞り込める', async () => {
		const normal = await post(alice, { text: 'custom-timeline extra normal' });
		const localOnly = await post(alice, { text: 'custom-timeline extra local only', localOnly: true });
		const cw = await post(alice, { text: 'custom-timeline extra cw text', cw: 'custom-timeline extra cw' });
		const pollNote = await post(alice, { text: 'custom-timeline extra poll', poll: { choices: ['custom-timeline extra poll choice 1', 'custom-timeline extra poll choice 2'] } });
		const quoteTarget = await post(bob, { text: 'custom-timeline extra quote target' });
		const quote = await post(alice, { renoteId: quoteTarget.id, text: 'custom-timeline extra quote' });
		const pureRenote = await post(alice, { renoteId: quoteTarget.id });
		const channel = (await api('channels/create', { name: 'custom-timeline extra channel' }, alice)).body;
		await api('channels/follow', { channelId: channel.id }, alice);
		const channelNote = await post(alice, { text: 'custom-timeline extra channel note', channelId: channel.id });
		const homeNote = await post(alice, { text: 'custom-timeline extra home visibility', visibility: 'home' });
		const fetchFiltered = async (params: Record<string, unknown>) => {
			const res = await api('notes/custom-timeline', { useHome: true, limit: 100, ...params }, alice);
			assert.strictEqual(res.status, 200);
			return res.body.map((note: misskey.entities.Note) => note.id);
		};

		assert.ok((await fetchFiltered({ localOnlyFilter: 'only' })).includes(localOnly.id));
		assert.ok(!(await fetchFiltered({ localOnlyFilter: 'only' })).includes(normal.id));
		assert.ok((await fetchFiltered({ cwFilter: 'only' })).includes(cw.id));
		assert.ok((await fetchFiltered({ pollFilter: 'only' })).includes(pollNote.id));
		assert.ok((await fetchFiltered({ quoteFilter: 'only' })).includes(quote.id));
		assert.ok(!(await fetchFiltered({ quoteFilter: 'only' })).includes(normal.id));
		assert.ok(!(await fetchFiltered({ quoteFilter: 'only' })).includes(pureRenote.id));
		assert.ok((await fetchFiltered({ visibilityFilter: 'home' })).includes(homeNote.id));
		assert.ok(!(await fetchFiltered({ visibilityFilter: 'home' })).includes(normal.id));
		assert.ok((await fetchFiltered({ channelFilter: 'exclude' })).includes(normal.id));
		assert.ok(!(await fetchFiltered({ channelFilter: 'exclude' })).includes(channelNote.id));
		assert.ok((await fetchFiltered({ channelFilter: 'only' })).includes(channelNote.id));
	});

	test('非表示ノートは内容条件の対象から外れる', async () => {
		const hiddenAuthor = await signup({ username: 'hiddentypeauthor' });
		const hiddenCw = await post(hiddenAuthor, { text: 'custom-timeline hidden cw body', cw: 'custom-timeline hidden cw' });
		await api('i/update', { makeNotesHiddenBefore: Math.floor(Date.now() / 1000) + 3600 }, hiddenAuthor);

		for (const cwFilter of ['only', 'exclude'] as const) {
			const res = await api('notes/custom-timeline', {
				useLocal: true,
				cwFilter,
			}, alice);
			assert.strictEqual(res.status, 200);
			assert.ok(!res.body.some((note: misskey.entities.Note) => note.id === hiddenCw.id));
		}
	});

	test('公開範囲フィルターは過去ノートの降格後の公開範囲で判定する', async () => {
		const author = await signup({ username: 'visibilityauthor' });
		const note = await post(author, { text: 'custom-timeline demoted visibility' });
		await api('i/update', { makeNotesFollowersOnlyBefore: Math.floor(Date.now() / 1000) + 3600 }, author);

		const followersRes = await api('notes/custom-timeline', {
			useHome: true,
			visibilityFilter: 'followers',
		}, author);
		assert.strictEqual(followersRes.status, 200);
		assert.ok(followersRes.body.some((x: misskey.entities.Note) => x.id === note.id));

		const publicRes = await api('notes/custom-timeline', {
			useHome: true,
			visibilityFilter: 'public',
		}, author);
		assert.strictEqual(publicRes.status, 200);
		assert.ok(!publicRes.body.some((x: misskey.entities.Note) => x.id === note.id));
	});

	test('ホーム受信元は自分のノートを返す', async () => {
		const own = await post(alice, { text: 'custom-timeline home source' });
		const res = await api('notes/custom-timeline', {
			useHome: true,
			includeKeywords: ['home source'],
		}, alice);
		assert.strictEqual(res.status, 200);
		assert.ok(res.body.some((note: misskey.entities.Note) => note.id === own.id));
	});
	test('リスト受信元は複数リストのノートを返す', async () => {
		const list1 = (await api('users/lists/create', { name: 'custom1' }, alice)).body;
		const list2 = (await api('users/lists/create', { name: 'custom2' }, alice)).body;
		await api('users/lists/push', { listId: list1.id, userId: bob.id }, alice);
		await api('users/lists/push', { listId: list2.id, userId: bob.id }, alice);
		const bobNote = await post(bob, { text: 'custom-timeline list source' });

		const res = await api('notes/custom-timeline', {
			listIds: [list1.id, list2.id],
			includeKeywords: ['list source'],
		}, alice);
		assert.strictEqual(res.status, 200);
		assert.ok(res.body.some((note: misskey.entities.Note) => note.id === bobNote.id));
	});

	test('受付済みリレー受信元はRedis上のリレー配送ノートを返す', async () => {
		const relay = await db.getRepository(MiRelay).save({
			id: genAidx(Date.now()),
			inbox: 'https://relay.example.com/inbox',
			status: 'accepted',
		});
		const relayNote = await post(alice, { text: 'custom-timeline relay source' });
		const redis = new Redis.Redis(loadConfig().redis);
		try {
			await redis.zadd(`zset:relayTimeline:${relay.id}`, Date.now(), relayNote.id);
			const res = await api('notes/custom-timeline', {
				relayIds: [relay.id],
				includeKeywords: ['relay source'],
			}, alice);
			assert.strictEqual(res.status, 200);
			assert.ok(res.body.some((note: misskey.entities.Note) => note.id === relayNote.id));

			const relays = await api('relays/list', {}, alice);
			assert.strictEqual(relays.status, 200);
			assert.ok(relays.body.some((x) => x.id === relay.id && x.inbox === relay.inbox));
		} finally {
			redis.disconnect();
		}
	});

	test('受付済みでも配送履歴がないリレーだけなら空のタイムラインを返す', async () => {
		const relay = await db.getRepository(MiRelay).save({
			id: genAidx(Date.now()),
			inbox: 'https://empty-relay.example.com/inbox',
			status: 'accepted',
		});

		const res = await api('notes/custom-timeline', {
			relayIds: [relay.id],
		}, alice);
		assert.strictEqual(res.status, 200);
		assert.deepStrictEqual(res.body, []);
	});

	test('キーワードの % はワイルドカードではなくリテラルとして扱う', async () => {
		const literal = await post(alice, { text: 'custom-timeline 100% literal' });
		const wildcardOnly = await post(alice, { text: 'custom-timeline 1000 literal' });

		const res = await api('notes/custom-timeline', {
			useLocal: true,
			includeKeywords: ['100%'],
		}, alice);
		assert.strictEqual(res.status, 200);
		assert.ok(res.body.some((note: misskey.entities.Note) => note.id === literal.id));
		assert.ok(!res.body.some((note: misskey.entities.Note) => note.id === wildcardOnly.id));
	});

	test('履歴のキーワード条件はリノート先の本文も対象にする', async () => {
		const target = await post(bob, { text: 'custom-timeline renote-target-key' });
		const renote = await post(alice, { renoteId: target.id });

		const res = await api('notes/custom-timeline', {
			useLocal: true,
			includeKeywords: ['renote-target-key'],
		}, alice);
		assert.strictEqual(res.status, 200);
		assert.ok(res.body.some((note: misskey.entities.Note) => note.id === renote.id));
	});

	test('非表示化されたリノート先の本文でキーワード判定しない', async () => {
		const hiddenAuthor = await signup({ username: 'hiddenauthor' });
		const target = await post(hiddenAuthor, { text: 'custom-timeline hidden-renote-target-key' });
		await api('i/update', { makeNotesHiddenBefore: Math.floor(Date.now() / 1000) + 3600 }, hiddenAuthor);
		const renote = await post(alice, { renoteId: target.id });

		const res = await api('notes/custom-timeline', {
			useLocal: true,
			includeKeywords: ['hidden-renote-target-key'],
		}, alice);
		assert.strictEqual(res.status, 200);
		assert.ok(!res.body.some((note: misskey.entities.Note) => note.id === renote.id));
	});

	test('キーワード走査の2バッチ目以降も日時境界を維持する', async () => {
		const oldVisible = await post(alice, { text: 'scan-window-include old visible' });
		await setTimeout(5);
		const sinceDate = Date.now();
		await setTimeout(5);
		const inRangeVisible = await post(alice, { text: 'scan-window-include in-range visible' });

		for (let i = 0; i < 20; i++) {
			const target = await post(bob, { text: `scan-window-include scan-window-exclude ${i}` });
			await post(alice, { renoteId: target.id });
		}
		await setTimeout(5);
		const untilDate = Date.now();

		const res = await api('notes/custom-timeline', {
			useLocal: true,
			includeKeywords: ['scan-window-include'],
			excludeKeywords: ['scan-window-exclude'],
			sinceDate,
			untilDate,
		}, alice);
		assert.strictEqual(res.status, 200);
		assert.ok(res.body.some((note: misskey.entities.Note) => note.id === inRangeVisible.id));
		assert.ok(!res.body.some((note: misskey.entities.Note) => note.id === oldVisible.id));
	});

	test('走査予算を超える不一致ノートがあっても空ページで履歴を打ち切らない', async () => {
		const poster = await signup({ username: 'customscanbudget' });
		const target = await post(poster, { text: 'custom-timeline scan-budget-target' });
		await setTimeout(5);
		const startedAt = Date.now();
		const fillerIds = Array.from({ length: 2000 }, (_, i) => genAidx(startedAt + 1 + i));
		await db.query(
			'INSERT INTO "note" ("id", "userId", "text", "visibility") SELECT unnest($1::varchar[]), $2, \'custom-timeline scan-budget-filler\', \'public\'',
			[fillerIds, poster.id],
		);

		const res = await api('notes/custom-timeline', {
			useLocal: true,
			userIds: [poster.id],
			includeKeywords: ['scan-budget-target'],
			limit: 1,
		}, alice);
		assert.strictEqual(res.status, 200);
		assert.deepStrictEqual(res.body.map((note: misskey.entities.Note) => note.id), [target.id]);
	}, 1000 * 60);

	test('下限日時だけの新着取得は複数バッチを古い順に走査する', async () => {
		await setTimeout(5);
		const sinceDate = Date.now();
		await setTimeout(5);

		for (let i = 0; i < 20; i++) {
			const target = await post(bob, { text: `since-only-include since-only-exclude ${i}` });
			await post(alice, { renoteId: target.id });
		}
		const olderVisible = await post(alice, { text: 'since-only-include older visible' });
		const newerVisible = await post(alice, { text: 'since-only-include newer visible' });
		assert.ok(olderVisible.id);
		assert.ok(newerVisible.id);
		assert.notStrictEqual(olderVisible.id, newerVisible.id);

		const res = await api('notes/custom-timeline', {
			useLocal: true,
			includeKeywords: ['since-only-include'],
			excludeKeywords: ['since-only-exclude'],
			sinceDate,
			limit: 1,
		}, alice);
		assert.strictEqual(res.status, 200);
		assert.strictEqual(res.body.length, 1);
		assert.strictEqual(res.body[0].id, olderVisible.id);
	});

	test('sinceId指定時は未使用のuntilDateで走査方向を変えない', async () => {
		const boundary = await post(alice, { text: 'mixed-boundary' });
		for (let i = 0; i < 20; i++) {
			const target = await post(bob, { text: `mixed-scan-include mixed-scan-exclude ${i}` });
			await post(alice, { renoteId: target.id });
		}
		const visible = await post(alice, { text: 'mixed-scan-include visible' });

		const res = await api('notes/custom-timeline', {
			useLocal: true,
			includeKeywords: ['mixed-scan-include'],
			excludeKeywords: ['mixed-scan-exclude'],
			sinceId: boundary.id,
			untilDate: Date.now(),
			limit: 1,
		}, alice);
		assert.strictEqual(res.status, 200);
		assert.strictEqual(res.body.length, 1);
		assert.strictEqual(res.body[0].id, visible.id);
	});

	test('epochの日時境界を指定時刻として扱う', async () => {
		const note = await post(alice, { text: 'epoch-boundary-include visible' });

		const sinceRes = await api('notes/custom-timeline', {
			useLocal: true,
			includeKeywords: ['epoch-boundary-include'],
			sinceDate: 0,
		}, alice);
		assert.strictEqual(sinceRes.status, 200);
		assert.ok(sinceRes.body.some((x: misskey.entities.Note) => x.id === note.id));

		const untilRes = await api('notes/custom-timeline', {
			useLocal: true,
			includeKeywords: ['epoch-boundary-include'],
			untilDate: 0,
		}, alice);
		assert.strictEqual(untilRes.status, 200);
		assert.ok(!untilRes.body.some((x: misskey.entities.Note) => x.id === note.id));
	});

	test('ローカルとグローバルのロールポリシー制限を適用する', async () => {
		const restricted = await signup({ username: 'restricted' });
		const createRole = async (policies: Record<string, unknown>) => (await api('admin/roles/create', {
			name: `custom-timeline-${Date.now()}-${Math.random()}`,
			description: '',
			color: null,
			iconUrl: null,
			displayOrder: 0,
			target: 'manual',
			condFormula: {},
			permissionGroup: 'Normal',
			isPublic: false,
			isExplorable: false,
			asBadge: false,
			canEditMembersByModerator: false,
			policies,
		}, root)).body;

		const ltlRole = await createRole({
			ltlAvailable: { useDefault: false, priority: 0, value: false },
		});
		await api('admin/roles/assign', { userId: restricted.id, roleId: ltlRole.id }, root);
		const homeNote = await post(restricted, { text: 'custom-timeline allowed home source' });
		const mixedRes = await api('notes/custom-timeline', { useHome: true, useLocal: true }, restricted);
		assert.strictEqual(mixedRes.status, 200);
		assert.ok(mixedRes.body.some((note: misskey.entities.Note) => note.id === homeNote.id));
		const ltlRes = await api('notes/custom-timeline', { useLocal: true }, restricted);
		assert.strictEqual(ltlRes.status, 400);
		assert.strictEqual(castAsError(ltlRes.body as unknown as Record<string, unknown>).error.code, 'LTL_DISABLED');
		await api('admin/roles/unassign', { userId: restricted.id, roleId: ltlRole.id }, root);
		await api('admin/roles/delete', { roleId: ltlRole.id }, root);

		const gtlRole = await createRole({
			gtlAvailable: { useDefault: false, priority: 0, value: false },
		});
		await api('admin/roles/assign', { userId: restricted.id, roleId: gtlRole.id }, root);
		const gtlRes = await api('notes/custom-timeline', { useGlobal: true }, restricted);
		assert.strictEqual(gtlRes.status, 400);
		assert.strictEqual(castAsError(gtlRes.body as unknown as Record<string, unknown>).error.code, 'GTL_DISABLED');
		await api('admin/roles/unassign', { userId: restricted.id, roleId: gtlRole.id }, root);
		await api('admin/roles/delete', { roleId: gtlRole.id }, root);
	});
});
