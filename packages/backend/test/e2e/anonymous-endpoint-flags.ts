/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, test } from 'vitest';
import { api, failedApiCall, post, signup } from '../utils.js';
import { DEFAULT_POLICIES } from '@/core/RoleService.js';
import type * as misskey from 'misskey-js';

// endpoint ごとの匿名公開フラグが、未ログイン応答だけを制御し、
// ログイン済み応答へ影響しないことを確認する。
describe('anonymous endpoint access flags', () => {
	let admin: misskey.entities.SignupResponse;
	let alice: misskey.entities.SignupResponse;
	let remoteUser: misskey.entities.SignupResponse;
	let note: misskey.entities.Note;
	let replyNote: misskey.entities.Note;
	let remoteNote: misskey.entities.Note;
	let clipId: string;
	const marker = `anonflag${randomUUID().replaceAll('-', '').slice(0, 12)}`;
	const tag = `anonflag${randomUUID().replaceAll('-', '').slice(0, 12)}`;

	const setFlag = async (flag: string, value: boolean) => {
		const res = await api('admin/update-meta', { [flag]: value }, admin);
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

	beforeAll(async () => {
		admin = await signup({ username: `admin_${randomUUID().slice(0, 8)}` });
		await api('admin/update-meta', { ugcVisibilityForVisitor: 'all' }, admin);
		await api('admin/roles/update-default-policies', {
			policies: { ...DEFAULT_POLICIES, canSearchNotes: true } as any,
		}, admin);
		alice = await signup({ username: `alice_${randomUUID().slice(0, 8)}` });
		remoteUser = await signup({ username: `remote_${randomUUID().slice(0, 8)}`, host: 'remote.example' });
		note = await post(alice, { text: `${marker} public note #${tag}` });
		replyNote = await post(alice, { text: `${marker} public reply`, replyId: note.id });
		remoteNote = await post(remoteUser, { text: `${marker} remote note` });
		const clip = await api('clips/create', { name: `${marker} clip`, isPublic: true }, alice);
		assert.strictEqual(clip.status, 200);
		clipId = clip.body.id;
		const addNote = await api('clips/add-note', { clipId, noteId: note.id }, alice);
		assert.strictEqual(addNote.status, 204);
	}, 1000 * 60 * 2);

	test('users/notes はフラグが off なら匿名へ空を返し、on なら投稿を返す', async () => {
		const off = await api('users/notes', { userId: alice.id, limit: 10 });
		assert.deepStrictEqual(off.body, []);

		await withFlag('allowAnonymousUserNotes', async () => {
			const on = await api('users/notes', { userId: alice.id, limit: 10 });
			assert.ok(on.body.some(item => item.id === note.id));
		});

		const authed = await api('users/notes', { userId: alice.id, limit: 10 }, alice);
		assert.ok(authed.body.some(item => item.id === note.id));
	});

	test('中央ゲート対象でも無効パラメータは従来通りINVALID_PARAMを返す', async () => {
		await failedApiCall({
			endpoint: 'notes/replies',
			// @ts-expect-error noteId必須の確認
			parameters: {},
			user: undefined,
		}, {
			status: 400,
			code: 'INVALID_PARAM',
			id: '3d81ceae-475f-4600-b2a8-2bc116157532',
		});
	});

	test('notes はフラグが off なら匿名へ空を返し、on なら公開ノートを返す', async () => {
		const off = await api('notes', { limit: 100 });
		assert.deepStrictEqual(off.body, []);

		await withFlag('allowAnonymousNotes', async () => {
			const on = await api('notes', { limit: 100 });
			assert.ok(on.body.some(item => item.id === note.id));
		});
	});

	test('global-timeline はフラグが off なら匿名へ空を返し、on ならリモート投稿を返す', async () => {
		const off = await api('notes/global-timeline', { limit: 100 });
		assert.deepStrictEqual(off.body, []);

		await withFlag('allowAnonymousGlobalTimeline', async () => {
			const on = await api('notes/global-timeline', { limit: 100 });
			assert.ok(on.body.some(item => item.id === remoteNote.id));
		});
	});

	test('notes/search はフラグが off なら匿名へ空を返し、on なら検索できる', async () => {
		const off = await api('notes/search', { query: marker, limit: 10 });
		assert.deepStrictEqual(off.body, []);

		await withFlag('allowAnonymousNoteSearch', async () => {
			const on = await api('notes/search', { query: marker, limit: 10 });
			assert.ok(on.body.some(item => item.id === note.id));
		});
	});

	test('notes/search-by-tag はフラグが off なら匿名へ空を返し、on なら検索できる', async () => {
		const off = await api('notes/search-by-tag', { tag, limit: 10 });
		assert.deepStrictEqual(off.body, []);

		await withFlag('allowAnonymousNoteSearchByTag', async () => {
			const on = await api('notes/search-by-tag', { tag, limit: 10 });
			assert.ok(on.body.some(item => item.id === note.id));
		});
	});

	test('notes/conversation はフラグが off なら匿名へ空を返し、on なら親ノートを返す', async () => {
		const off = await api('notes/conversation', { noteId: replyNote.id, limit: 10 });
		assert.deepStrictEqual(off.body, []);

		await withFlag('allowAnonymousNoteConversation', async () => {
			const on = await api('notes/conversation', { noteId: replyNote.id, limit: 10 });
			assert.ok(on.body.some(item => item.id === note.id));
		});

		const authed = await api('notes/conversation', { noteId: replyNote.id, limit: 10 }, alice);
		assert.ok(authed.body.some(item => item.id === note.id));
	});

	test('notes/clips はフラグが off なら匿名へ空を返し、on なら公開クリップを返す', async () => {
		const off = await api('notes/clips', { noteId: note.id });
		assert.deepStrictEqual(off.body, []);

		await withFlag('allowAnonymousNoteClips', async () => {
			const on = await api('notes/clips', { noteId: note.id });
			assert.ok(on.body.some(item => item.id === clipId));
		});

		const authed = await api('notes/clips', { noteId: note.id }, alice);
		assert.ok(authed.body.some(item => item.id === clipId));
	});

	test('users/show はフラグが off なら匿名へ noSuchUser を返し、on ならユーザーを返す', async () => {
		const off = await api('users/show', { userId: alice.id });
		assert.strictEqual((off.body as any).error.code, 'NO_SUCH_USER');

		await withFlag('allowAnonymousUserShow', async () => {
			const on = await api('users/show', { userId: alice.id });
			assert.strictEqual(on.status, 200);
			assert.strictEqual(on.body.id, alice.id);
		});

		const authed = await api('users/show', { userId: alice.id }, alice);
		assert.strictEqual(authed.status, 200);
	});

	test('users/search はフラグが off なら匿名へ空を返し、on ならユーザーを返す', async () => {
		const off = await api('users/search', { query: alice.username, detail: false });
		assert.deepStrictEqual(off.body, []);

		await withFlag('allowAnonymousUserSearch', async () => {
			const on = await api('users/search', { query: alice.username, detail: false });
			assert.ok(on.body.some(item => item.id === alice.id));
		});
	});

	test('users/search-by-username-and-host はフラグが off なら匿名へ空を返し、on ならユーザーを返す', async () => {
		const off = await api('users/search-by-username-and-host', { username: alice.username, detail: false });
		assert.deepStrictEqual(off.body, []);

		await withFlag('allowAnonymousUserSearchByUsernameAndHost', async () => {
			const on = await api('users/search-by-username-and-host', { username: alice.username, detail: false });
			assert.ok(on.body.some(item => item.id === alice.id));
		});
	});

	test('pinned-users はフラグが off なら匿名へ空を返し、on ならユーザーを返す', async () => {
		await api('admin/update-meta', { pinnedUsers: [alice.username] }, admin);
		try {
			const off = await api('pinned-users', {});
			assert.deepStrictEqual(off.body, []);

			await withFlag('allowAnonymousPinnedUsers', async () => {
				const on = await api('pinned-users', {});
				assert.ok(on.body.some(item => item.id === alice.id));
			});
		} finally {
			await api('admin/update-meta', { pinnedUsers: [] }, admin);
		}
	});
});
