/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { beforeAll, beforeEach, describe, test } from 'vitest';
import { MiInstance, MiNote, MiUser, MiUserProfile } from '@/models/_.js';
import { api, failedApiCall, initTestDb, post, signup, successfulApiCall, waitFire } from '../utils.js';
import type * as misskey from 'misskey-js';

describe('user server block', () => {
	let alice: misskey.entities.SignupResponse;
	let reactor: misskey.entities.SignupResponse;
	let remoteNote: misskey.entities.Note;
	let nestedQuoteNote: misskey.entities.Note;
	let deepQuoteNote: misskey.entities.Note;
	let deeperQuoteNote: misskey.entities.Note;

	const REMOTE_HOST = 'user-blocked.example';
	const REMOTE_USER_ID = 'usbremoteuser0000000000001';
	const REMOTE_USER_URI = `https://${REMOTE_HOST}/users/blocked`;

	beforeAll(async () => {
		const db = await initTestDb(true);
		alice = await signup();
		reactor = await signup();

		await db.getRepository(MiInstance).insert({
			id: 'usbremoteinstance00000001',
			firstRetrievedAt: new Date(),
			host: REMOTE_HOST,
			usersCount: 1,
		});
		await db.getRepository(MiUser).insert({
			id: REMOTE_USER_ID,
			username: 'blocked',
			usernameLower: 'blocked',
			host: REMOTE_HOST,
			uri: REMOTE_USER_URI,
			inbox: `${REMOTE_USER_URI}/inbox`,
			sharedInbox: `https://${REMOTE_HOST}/inbox`,
			updatedAt: new Date(),
		});
		await db.getRepository(MiUserProfile).insert({
			userId: REMOTE_USER_ID,
		});

		remoteNote = await post(alice, { text: 'remote note fixture' });
		await db.getRepository(MiNote).update({ id: remoteNote.id }, {
			userId: REMOTE_USER_ID,
			userHost: REMOTE_HOST,
			uri: `https://${REMOTE_HOST}/notes/remote-note`,
		});
		const replyToRemoteNote = await post(alice, { text: 'reply to remote note', replyId: remoteNote.id });
		nestedQuoteNote = await post(alice, { text: 'quote of reply to remote note', renoteId: replyToRemoteNote.id });
		deepQuoteNote = await post(alice, { text: 'quote of quote of reply to remote note', renoteId: nestedQuoteNote.id });
		deeperQuoteNote = await post(alice, { text: 'quote of quote of quote of reply to remote note', renoteId: deepQuoteNote.id });
		await db.destroy();
	}, 1000 * 60 * 2);

	beforeEach(async () => {
		await successfulApiCall({ endpoint: 'i/update', parameters: { blockedInstances: [] }, user: alice });
	});

	test('blockedInstances を正規化して更新できる', async () => {
		const response = await successfulApiCall({
			endpoint: 'i/update',
			parameters: { blockedInstances: [' Example.COM. ', 'example.com', '例え.jp'] },
			user: alice,
		});

		assert.deepStrictEqual(response.blockedInstances, ['example.com', 'xn--r8jz45g.jp']);
	});

	test('blockedInstances に不正なホストを設定できない', async () => {
		await failedApiCall({
			endpoint: 'i/update',
			parameters: { blockedInstances: ['https://remote.example'] },
			user: alice,
		}, {
			status: 422,
			code: 'INVALID_INSTANCE_HOST',
			id: '76f19352-0faa-479b-a112-ef81fcc645b4',
		});

		await failedApiCall({
			endpoint: 'i/update',
			parameters: { blockedInstances: ['remote.example/users/alice'] },
			user: alice,
		}, {
			status: 422,
			code: 'INVALID_INSTANCE_HOST',
			id: '76f19352-0faa-479b-a112-ef81fcc645b4',
		});
	});

	test('blockedInstances にローカルホストを設定できない', async () => {
		await failedApiCall({
			endpoint: 'i/update',
			parameters: { blockedInstances: ['misskey.local'] },
			user: alice,
		}, {
			status: 422,
			code: 'CANNOT_BLOCK_LOCAL_INSTANCE',
			id: '78957968-8b0a-42d0-be0a-869b6f52772c',
		});
	});

	test('ブロックしたサーバーのユーザーを users/show で表示しない', async () => {
		await successfulApiCall({ endpoint: 'i/update', parameters: { blockedInstances: [REMOTE_HOST] }, user: alice });

		await failedApiCall({
			endpoint: 'users/show',
			parameters: { userId: REMOTE_USER_ID },
			user: alice,
		}, {
			status: 403,
			code: 'INSTANCE_BLOCKED_BY_USER',
			id: '917d8b38-51fa-4f69-ae66-6a74f1eb685e',
		});
	});

	test('ブロックしたサーバーのユーザー名照会を users/show で拒否する', async () => {
		await successfulApiCall({ endpoint: 'i/update', parameters: { blockedInstances: [REMOTE_HOST] }, user: alice });

		await failedApiCall({
			endpoint: 'users/show',
			parameters: { username: 'blocked', host: REMOTE_HOST },
			user: alice,
		}, {
			status: 403,
			code: 'INSTANCE_BLOCKED_BY_USER',
			id: '917d8b38-51fa-4f69-ae66-6a74f1eb685e',
		});
	});

	test('users/show の一括取得からブロックしたサーバーのユーザーを除く', async () => {
		await successfulApiCall({ endpoint: 'i/update', parameters: { blockedInstances: [REMOTE_HOST] }, user: alice });

		const response = await successfulApiCall({
			endpoint: 'users/show',
			parameters: { userIds: [alice.id, REMOTE_USER_ID] },
			user: alice,
		});

		assert.deepStrictEqual(response.map(user => user.id), [alice.id]);
	});

	test('ブロック先ホストに関係するピン留めでもログイン済みの pinnedNoteIds を保持する', async () => {
		await successfulApiCall({ endpoint: 'i/pin', parameters: { noteId: nestedQuoteNote.id }, user: alice });
		await successfulApiCall({ endpoint: 'i/update', parameters: { blockedInstances: [REMOTE_HOST] }, user: alice });

		const response = await successfulApiCall({
			endpoint: 'users/show',
			parameters: { userId: alice.id },
			user: alice,
		});

		assert.deepStrictEqual(response.pinnedNoteIds, [nestedQuoteNote.id]);
		assert.deepStrictEqual(response.pinnedNotes, []);

		await successfulApiCall({ endpoint: 'i/unpin', parameters: { noteId: nestedQuoteNote.id }, user: alice });
	});

	test('ブロックしたサーバーのノートを notes/show で表示しない', async () => {
		await successfulApiCall({ endpoint: 'i/update', parameters: { blockedInstances: [REMOTE_HOST] }, user: alice });

		await failedApiCall({
			endpoint: 'notes/show',
			parameters: { noteId: remoteNote.id },
			user: alice,
		}, {
			status: 403,
			code: 'INSTANCE_BLOCKED_BY_USER',
			id: 'f84c8d70-7ee8-4c33-9664-e959203e49a3',
		});
	});

	test('引用元の返信先がブロックしたサーバーのノートを notes/show で表示しない', async () => {
		await successfulApiCall({ endpoint: 'i/update', parameters: { blockedInstances: [REMOTE_HOST] }, user: alice });

		await failedApiCall({
			endpoint: 'notes/show',
			parameters: { noteId: nestedQuoteNote.id },
			user: alice,
		}, {
			status: 403,
			code: 'INSTANCE_BLOCKED_BY_USER',
			id: 'f84c8d70-7ee8-4c33-9664-e959203e49a3',
		});
	});

	test('深い引用元にブロックしたサーバーのノートを含むノートを notes/show で表示しない', async () => {
		await successfulApiCall({ endpoint: 'i/update', parameters: { blockedInstances: [REMOTE_HOST] }, user: alice });

		await failedApiCall({
			endpoint: 'notes/show',
			parameters: { noteId: deepQuoteNote.id },
			user: alice,
		}, {
			status: 403,
			code: 'INSTANCE_BLOCKED_BY_USER',
			id: 'f84c8d70-7ee8-4c33-9664-e959203e49a3',
		});
	});

	test('深い引用元にブロックしたサーバーのノートを含むノートを一覧へ出さない', async () => {
		const before = await successfulApiCall({
			endpoint: 'notes/quotes',
			parameters: { noteId: nestedQuoteNote.id },
			user: alice,
		});
		assert.deepStrictEqual(before.map(note => note.id), [deepQuoteNote.id]);

		await successfulApiCall({ endpoint: 'i/update', parameters: { blockedInstances: [REMOTE_HOST] }, user: alice });
		const after = await successfulApiCall({
			endpoint: 'notes/quotes',
			parameters: { noteId: nestedQuoteNote.id },
			user: alice,
		});
		assert.deepStrictEqual(after, []);
	});

	test('より深い引用元にブロックしたサーバーのノートを含むノートを notes/show で表示しない', async () => {
		await successfulApiCall({ endpoint: 'i/update', parameters: { blockedInstances: [REMOTE_HOST] }, user: alice });

		await failedApiCall({
			endpoint: 'notes/show',
			parameters: { noteId: deeperQuoteNote.id },
			user: alice,
		}, {
			status: 403,
			code: 'INSTANCE_BLOCKED_BY_USER',
			id: 'f84c8d70-7ee8-4c33-9664-e959203e49a3',
		});
	});

	test('より深い引用元にブロックしたサーバーのノートを含むノートを一覧へ出さない', async () => {
		const before = await successfulApiCall({
			endpoint: 'notes/quotes',
			parameters: { noteId: deepQuoteNote.id },
			user: alice,
		});
		assert.deepStrictEqual(before.map(note => note.id), [deeperQuoteNote.id]);

		await successfulApiCall({ endpoint: 'i/update', parameters: { blockedInstances: [REMOTE_HOST] }, user: alice });
		const after = await successfulApiCall({
			endpoint: 'notes/quotes',
			parameters: { noteId: deepQuoteNote.id },
			user: alice,
		});
		assert.deepStrictEqual(after, []);
	});

	test('深い引用元にブロックしたサーバーのノートを含むリアクション通知をリアルタイム配信しない', async () => {
		await successfulApiCall({ endpoint: 'i/update', parameters: { blockedInstances: [REMOTE_HOST] }, user: alice });
		await api('notifications/mark-all-as-read', {}, alice);

		const fired = await waitFire(
			alice,
			'main',
			() => successfulApiCall({
				endpoint: 'notes/reactions/create',
				parameters: { noteId: deepQuoteNote.id, reaction: 'like' },
				user: reactor,
			}),
			msg => msg.type === 'unreadNotification',
		);

		assert.strictEqual(fired, false);
	});

	test('ブロックしたサーバーの URI を ap/show で拒否する', async () => {
		await successfulApiCall({ endpoint: 'i/update', parameters: { blockedInstances: [REMOTE_HOST] }, user: alice });
		await api('admin/update-meta', { federation: 'all' }, alice);

		try {
			await failedApiCall({
				endpoint: 'ap/show',
				parameters: { uri: REMOTE_USER_URI },
				user: alice,
			}, {
				status: 403,
				code: 'INSTANCE_BLOCKED_BY_USER',
				id: '081c86ea-1423-49ce-9572-69f6fe7dd08f',
			});
		} finally {
			await api('admin/update-meta', { federation: 'none' }, alice);
		}
	});

	test('users/search-by-username-and-host からブロックしたサーバーのユーザーを除く', async () => {
		const before = await successfulApiCall({
			endpoint: 'users/search-by-username-and-host',
			parameters: { username: 'blocked', host: REMOTE_HOST },
			user: alice,
		});
		assert.deepStrictEqual(before.map(user => user.id), [REMOTE_USER_ID]);

		await successfulApiCall({ endpoint: 'i/update', parameters: { blockedInstances: [REMOTE_HOST] }, user: alice });
		const after = await successfulApiCall({
			endpoint: 'users/search-by-username-and-host',
			parameters: { username: 'blocked', host: REMOTE_HOST },
			user: alice,
		});
		assert.deepStrictEqual(after, []);
	});

	test('ブロックしていないサーバーのユーザーは users/show で表示できる', async () => {
		const response = await successfulApiCall({
			endpoint: 'users/show',
			parameters: { userId: REMOTE_USER_ID },
			user: alice,
		});

		assert.strictEqual(response.id, REMOTE_USER_ID);
	});
});
