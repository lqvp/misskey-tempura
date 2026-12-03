/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { beforeAll, describe, test } from 'vitest';
import { api, failedApiCall, post, role, signup, successfulApiCall } from '../utils.js';
import type * as misskey from 'misskey-js';

describe('multiple reactions', () => {
	let root: misskey.entities.SignupResponse;
	let alice: misskey.entities.SignupResponse;
	let bob: misskey.entities.SignupResponse;

	beforeAll(async () => {
		root = await signup();
		alice = await signup();
		bob = await signup();
	}, 1000 * 60 * 2);

	test('別のリアクションを置き換えずに追加し、myReactions を返す', async () => {
		const note = await post(alice, { text: 'multiple reactions target' });

		await successfulApiCall({ endpoint: 'notes/reactions/create', parameters: { noteId: note.id, reaction: '👍' }, user: bob });
		await successfulApiCall({ endpoint: 'notes/reactions/create', parameters: { noteId: note.id, reaction: '🎉' }, user: bob });

		const res = await successfulApiCall({ endpoint: 'notes/show', parameters: { noteId: note.id }, user: bob });
		assert.deepStrictEqual(res.myReactions, ['👍', '🎉']);
		assert.strictEqual(res.myReaction, '🎉');
		assert.strictEqual(res.reactions['👍'], 1);
		assert.strictEqual(res.reactions['🎉'], 1);
	});

	test('同じリアクションの重複追加は拒否される', async () => {
		const note = await post(alice, { text: 'duplicate reaction target' });

		await successfulApiCall({ endpoint: 'notes/reactions/create', parameters: { noteId: note.id, reaction: '👍' }, user: bob });
		await failedApiCall({ endpoint: 'notes/reactions/create', parameters: { noteId: note.id, reaction: '👍' }, user: bob }, {
			status: 400,
			code: 'ALREADY_REACTED',
			id: '71efcf98-86d6-4e2b-b2ad-9d032369366b',
		});
	});

	test('reaction 指定の削除は対象だけを残し、未指定削除は全件消す', async () => {
		const note = await post(alice, { text: 'delete reactions target' });

		await successfulApiCall({ endpoint: 'notes/reactions/create', parameters: { noteId: note.id, reaction: '👍' }, user: bob });
		await successfulApiCall({ endpoint: 'notes/reactions/create', parameters: { noteId: note.id, reaction: '🎉' }, user: bob });
		await successfulApiCall({ endpoint: 'notes/reactions/delete', parameters: { noteId: note.id, reaction: '👍' }, user: bob });

		const afterTargetedDelete = await successfulApiCall({ endpoint: 'notes/show', parameters: { noteId: note.id }, user: bob });
		assert.deepStrictEqual(afterTargetedDelete.myReactions, ['🎉']);
		assert.strictEqual(afterTargetedDelete.myReaction, '🎉');

		await successfulApiCall({ endpoint: 'notes/reactions/delete', parameters: { noteId: note.id }, user: bob });
		const afterDeleteAll = await successfulApiCall({ endpoint: 'notes/show', parameters: { noteId: note.id }, user: bob });
		assert.strictEqual(afterDeleteAll.myReaction, undefined);
		assert.strictEqual(afterDeleteAll.myReactions, undefined);
		assert.strictEqual(afterDeleteAll.reactionCount, 0);
	});

	test('reactionsPerNoteLimit を超える追加は拒否される', async () => {
		const user = await signup();
		const createdRole = await role(root, { name: 'oneReactionOnly' }, {
			reactionsPerNoteLimit: { useDefault: false, priority: 0, value: 1 },
		});
		const assign = await api('admin/roles/assign', { userId: user.id, roleId: createdRole.id }, root);
		assert.strictEqual(assign.status, 204);

		for (let i = 0; i < 100; i++) {
			const me = await api('i', {}, user);
			if (me.status === 200 && (me.body as any).policies.reactionsPerNoteLimit === 1) break;
			await new Promise(x => setTimeout(x, 10));
		}

		const note = await post(alice, { text: 'reaction limit target' });
		await successfulApiCall({ endpoint: 'notes/reactions/create', parameters: { noteId: note.id, reaction: '👍' }, user });
		await failedApiCall({ endpoint: 'notes/reactions/create', parameters: { noteId: note.id, reaction: '🎉' }, user }, {
			status: 400,
			code: 'TOO_MANY_REACTIONS',
			id: 'd56bc3e5-fe42-4af8-9574-3205ae89c023',
		});

		await api('admin/roles/unassign', { userId: user.id, roleId: createdRole.id }, root);
		await api('admin/roles/delete', { roleId: createdRole.id }, root);
	});
});
