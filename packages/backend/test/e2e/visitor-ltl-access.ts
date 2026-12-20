/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { beforeAll, describe, test } from 'vitest';
import { MiNote } from '@/models/_.js';
import { api, initTestDb, post, signup } from '../utils.js';
import type * as misskey from 'misskey-js';

// ローカル投稿の匿名タイムライン公開はサーバー設定のフラグ(既定 off)で制御されること。
// off の間は REST LTL が空配列になり、匿名の GTL にもローカル投稿を出さない。
// on にすると匿名の LTL/GTL の両方にローカル投稿を返す。
describe('visitor local timeline switch', () => {
	let admin: misskey.entities.SignupResponse;
	let remoteUser: misskey.entities.SignupResponse;
	let remoteQuoteUser: misskey.entities.SignupResponse;
	let remoteReplyUser: misskey.entities.SignupResponse;
	let restrictedRemoteUser: misskey.entities.SignupResponse;
	let note: misskey.entities.Note;
	let remoteNote: misskey.entities.Note;

	beforeAll(async () => {
		// 最初のサインアップユーザーは管理者になる
		admin = await signup({ username: 'admin_ltl' });
		// 匿名GTLでリモート投稿も検証できるよう、訪問者向けUGC公開範囲はallにする
		await api('admin/update-meta', {
			ugcVisibilityForVisitor: 'all',
			// endpoint フラグの既定 off ではなく、ローカル投稿フラグの効果を検証する
			allowAnonymousGlobalTimeline: true,
			// 引用・返信fixtureを疑似リモートユーザーで作れるよう、 unfamiliar remote 制限はこのテストでは外す
			blockMentionsFromUnfamiliarRemoteUsers: false,
		}, admin);
		remoteUser = await signup({ username: 'remote_ltl', host: 'remote.example' });
		remoteQuoteUser = await signup({ username: 'remote_quote_ltl', host: 'remote.example' });
		remoteReplyUser = await signup({ username: 'remote_reply_ltl', host: 'remote.example' });
		restrictedRemoteUser = await signup({ username: 'restricted_remote', host: 'remote.example' });
		await api('i/update', { requireSigninToViewContents: true }, restrictedRemoteUser);
		note = await post(admin, { text: 'ltl access target' });
		remoteNote = await post(remoteUser, { text: 'remote gtl target' });
	}, 1000 * 60 * 2);

	test('匿名はフラグが off の間空の応答', async () => {
		const res = await api('notes/local-timeline', {});
		assert.strictEqual(res.status, 200);
		assert.deepStrictEqual(res.body, []);
	});

	test('フラグを on にすると匿名でも LTL/GTL にローカル投稿を返す', async () => {
		await api('admin/update-meta', { allowAnonymousLocalTimeline: true }, admin);
		const res = await api('notes/local-timeline', {});
		assert.strictEqual(res.status, 200);
		assert.ok(Array.isArray(res.body) && res.body.some((n: misskey.entities.Note) => n.id === note.id));

		const gtl = await api('notes/global-timeline', { limit: 100 });
		assert.strictEqual(gtl.status, 200);
		assert.ok((gtl.body as misskey.entities.Note[]).some(n => n.id === note.id));

		await api('admin/update-meta', { allowAnonymousLocalTimeline: false }, admin);
		const res2 = await api('notes/local-timeline', {});
		assert.deepStrictEqual(res2.body, []);
	});

	test('フラグが off の匿名GTLはローカル投稿を除きリモート投稿を返す', async () => {
		const res = await api('notes/global-timeline', { limit: 100 });
		assert.strictEqual(res.status, 200);
		const notes = res.body as misskey.entities.Note[];
		assert.ok(notes.some(n => n.id === remoteNote.id));
		assert.ok(!notes.some(n => n.id === note.id));
	});

	test('フラグが off の匿名GTLは内側のローカル投稿を返さない', async () => {
		const boost = await post(remoteUser, { renoteId: note.id });
		const quote = await post(remoteQuoteUser, { text: 'remote quote target', renoteId: note.id });
		const reply = await post(remoteReplyUser, { text: 'remote reply target', replyId: note.id });
		const restrictedQuote = await post(restrictedRemoteUser, { text: 'restricted remote quote target', renoteId: note.id });
		const restrictedTarget = await post(restrictedRemoteUser, { text: 'restricted remote target' });
		const quoteOfRestricted = await post(remoteQuoteUser, { text: 'quote of restricted target', renoteId: restrictedTarget.id });
		const replyToRestricted = await post(remoteReplyUser, { text: 'reply to restricted target', replyId: restrictedTarget.id });
		const quoteAndReply = await post(remoteQuoteUser, { text: 'remote quote reply target', renoteId: note.id, replyId: note.id });
		const titledQuote = await post(remoteReplyUser, { renoteId: note.id });
		const db = await initTestDb(true);
		try {
			await db.getRepository(MiNote).update({ id: titledQuote.id }, {
				name: 'remote title',
				url: 'https://remote.example/notes/titled-quote',
				uri: 'https://remote.example/notes/titled-quote',
			});
		} finally {
			await db.destroy();
		}
		const newestBoost = await post(remoteUser, { renoteId: note.id });
		const emptyTitledBoost = await post(remoteUser, { renoteId: note.id });
		const missingTargetBoost = await post(remoteUser, { renoteId: note.id });
		const emptyTitleDb = await initTestDb(true);
		try {
			await emptyTitleDb.getRepository(MiNote).update({ id: emptyTitledBoost.id }, {
				name: '',
				url: 'https://remote.example/notes/empty-titled-boost',
				uri: 'https://remote.example/notes/empty-titled-boost',
			});
			await emptyTitleDb.getRepository(MiNote).update({ id: missingTargetBoost.id }, {
				renoteId: 'missing-target',
			});
		} finally {
			await emptyTitleDb.destroy();
		}

		const res = await api('notes/global-timeline', { limit: 100 });
		assert.strictEqual(res.status, 200);
		const notes = res.body as misskey.entities.Note[];
		assert.ok(!notes.some(n => n.id === boost.id));
		assert.ok(!notes.some(n => n.id === newestBoost.id));
		assert.ok(!notes.some(n => n.id === emptyTitledBoost.id));
		assert.ok(!notes.some(n => n.id === missingTargetBoost.id));
		assert.ok(!notes.some(n => n.id === restrictedQuote.id));
		assert.ok(!notes.some(n => n.id === quoteOfRestricted.id));
		assert.ok(!notes.some(n => n.id === replyToRestricted.id));

		const authedRes = await api('notes/global-timeline', { limit: 100 }, admin);
		assert.strictEqual(authedRes.status, 200);
		assert.ok((authedRes.body as misskey.entities.Note[]).some(n => n.id === replyToRestricted.id));

		const packedQuote = notes.find(n => n.id === quote.id);
		assert.ok(packedQuote);
		assert.strictEqual(packedQuote.renote?.text, null);

		const packedReply = notes.find(n => n.id === reply.id);
		assert.ok(packedReply);
		assert.strictEqual(packedReply.reply?.text, null);

		const packedQuoteAndReply = notes.find(n => n.id === quoteAndReply.id);
		assert.ok(packedQuoteAndReply);
		assert.strictEqual(packedQuoteAndReply.renote?.text, null);
		assert.strictEqual(packedQuoteAndReply.reply?.text, null);

		const packedTitledQuote = notes.find(n => n.id === titledQuote.id);
		assert.ok(packedTitledQuote);
		assert.ok(packedTitledQuote.text?.includes('remote title'));
		assert.strictEqual(packedTitledQuote.renote?.text, null);

		const firstPage = await api('notes/global-timeline', { limit: 1 });
		assert.strictEqual(firstPage.status, 200);
		assert.strictEqual((firstPage.body as misskey.entities.Note[]).length, 1);
		assert.notStrictEqual((firstPage.body as misskey.entities.Note[])[0].id, newestBoost.id);
		assert.notStrictEqual((firstPage.body as misskey.entities.Note[])[0].id, emptyTitledBoost.id);
		assert.notStrictEqual((firstPage.body as misskey.entities.Note[])[0].id, missingTargetBoost.id);
	});

	test('ログイン済みユーザーはフラグに関係なく取得できる', async () => {
		const res = await api('notes/local-timeline', {}, admin);
		assert.strictEqual(res.status, 200);
		assert.ok(Array.isArray(res.body) && res.body.some((n: misskey.entities.Note) => n.id === note.id));

		const gtl = await api('notes/global-timeline', { limit: 100 }, admin);
		assert.strictEqual(gtl.status, 200);
		assert.ok((gtl.body as misskey.entities.Note[]).some(n => n.id === note.id));
	});
});
