/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'node:assert';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { api, castAsError, signup, uploadFile } from '../utils.js';
import type * as misskey from 'misskey-js';

describe('Chat', () => {
	let alice: misskey.entities.SignupResponse;
	let bob: misskey.entities.SignupResponse;

	beforeAll(async () => {
		alice = await signup({ username: 'alice' });
		bob = await signup({ username: 'bob' });
		await api('i/update', { chatScope: 'everyone' }, bob);
	}, 1000 * 60 * 2);

	afterAll(async () => {
		// 未読通知の遅延処理が Redis 切断後に走らないようにする
		await new Promise(resolve => setTimeout(resolve, 3500));
	}, 1000 * 10);

	test('自分のメッセージを編集できる', async () => {
		const created = await api('chat/messages/create-to-user', {
			toUserId: bob.id,
			text: 'before',
		}, alice);
		assert.strictEqual(created.status, 200);

		const res = await api('chat/messages/update', {
			messageId: created.body.id,
			text: ' after ',
			fileId: null,
		}, alice);

		assert.strictEqual(res.status, 200);
		assert.strictEqual(res.body.text, 'after');
		assert.strictEqual(typeof res.body.updatedAt, 'string');
	});

	test('添付ファイルを外して編集できる', async () => {
		const file = (await uploadFile(alice)).body;
		assert.ok(file);

		const created = await api('chat/messages/create-to-user', {
			toUserId: bob.id,
			fileId: file.id,
		}, alice);
		assert.strictEqual(created.status, 200);
		assert.strictEqual(created.body.fileId, file.id);

		const res = await api('chat/messages/update', {
			messageId: created.body.id,
			text: 'caption',
			fileId: null,
		}, alice);

		assert.strictEqual(res.status, 200);
		assert.strictEqual(res.body.text, 'caption');
		assert.strictEqual(res.body.fileId, null);
		assert.strictEqual(res.body.file, null);
	});

	test('本文も添付ファイルもない状態には更新できない', async () => {
		const created = await api('chat/messages/create-to-user', {
			toUserId: bob.id,
			text: 'before',
		}, alice);
		assert.strictEqual(created.status, 200);

		const res = await api('chat/messages/update', {
			messageId: created.body.id,
			text: null,
			fileId: null,
		}, alice);

		assert.strictEqual(res.status, 400);
		assert.strictEqual(castAsError(res.body).error.code, 'CONTENT_REQUIRED');
		assert.strictEqual(castAsError(res.body).error.id, '0545590e-749a-400c-ba3a-8bebd3bc4aca');
	});

	test('他人のメッセージは編集できない', async () => {
		const created = await api('chat/messages/create-to-user', {
			toUserId: bob.id,
			text: 'before',
		}, alice);
		assert.strictEqual(created.status, 200);

		const res = await api('chat/messages/update', {
			messageId: created.body.id,
			text: 'edited by bob',
			fileId: null,
		}, bob);

		assert.strictEqual(res.status, 400);
		assert.strictEqual(castAsError(res.body).error.code, 'NO_SUCH_MESSAGE');
		assert.strictEqual(castAsError(res.body).error.id, '70166c8e-8882-4066-b472-5c6453b7732f');
	});

	test('ブロックされた後は自分のメッセージを編集できない', async () => {
		const created = await api('chat/messages/create-to-user', {
			toUserId: bob.id,
			text: 'before',
		}, alice);
		assert.strictEqual(created.status, 200);

		await api('blocking/create', { userId: alice.id }, bob);
		try {
			const res = await api('chat/messages/update', {
				messageId: created.body.id,
				text: 'after block',
				fileId: null,
			}, alice);

			assert.strictEqual(res.status, 400);
			assert.strictEqual(castAsError(res.body).error.code, 'YOU_HAVE_BEEN_BLOCKED');
			assert.strictEqual(castAsError(res.body).error.id, '6520435e-b743-4ae7-999b-ddc647b37b66');
		} finally {
			await api('blocking/delete', { userId: alice.id }, bob);
		}
	});

	test('受信範囲を狭められた後は自分のメッセージを編集できない', async () => {
		const sender = await signup();
		const recipient = await signup();
		await api('i/update', { chatScope: 'everyone' }, recipient);

		const created = await api('chat/messages/create-to-user', {
			toUserId: recipient.id,
			text: 'before',
		}, sender);
		assert.strictEqual(created.status, 200);

		await api('i/update', { chatScope: 'none' }, recipient);
		const res = await api('chat/messages/update', {
			messageId: created.body.id,
			text: 'after scope change',
			fileId: null,
		}, sender);

		assert.strictEqual(res.status, 400);
		assert.strictEqual(castAsError(res.body).error.code, 'RECIPIENT_CANNOT_CHAT');
		assert.strictEqual(castAsError(res.body).error.id, '7222bedd-8200-4fdf-bd79-1a014ef79993');
	});

	test('退室後はルームの自分のメッセージを編集できない', async () => {
		const room = await api('chat/rooms/create', {
			name: 'update restriction test',
		}, alice);
		assert.strictEqual(room.status, 200);

		await api('chat/rooms/invitations/create', {
			roomId: room.body.id,
			userId: bob.id,
		}, alice);
		await api('chat/rooms/join', {
			roomId: room.body.id,
		}, bob);

		const created = await api('chat/messages/create-to-room', {
			toRoomId: room.body.id,
			text: 'before leave',
		}, bob);
		assert.strictEqual(created.status, 200);

		await api('chat/rooms/leave', {
			roomId: room.body.id,
		}, bob);

		const res = await api('chat/messages/update', {
			messageId: created.body.id,
			text: 'after leave',
			fileId: null,
		}, bob);

		assert.strictEqual(res.status, 400);
		assert.strictEqual(castAsError(res.body).error.code, 'NOT_ROOM_MEMBER');
		assert.strictEqual(castAsError(res.body).error.id, '15a60109-fc60-4715-9401-2f891c69ddfd');
	});
});
