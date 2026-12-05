/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { beforeAll, describe, test } from 'vitest';
import { api, castAsError, randomString, role, signup } from '../utils.js';
import type * as misskey from 'misskey-js';

describe('follow role policies', () => {
	let root: misskey.entities.SignupResponse;

	beforeAll(async () => {
		// 最初のユーザーは root (管理者) になる
		root = await signup({ username: 'root_follow_policy' });
	}, 1000 * 60 * 2);

	async function waitForPolicies(user: misskey.entities.SignupResponse, predicate: (policies: any) => boolean): Promise<void> {
		for (let i = 0; i < 100; i++) {
			const me = await api('i', {}, user);
			if (me.status === 200 && predicate((me.body as any).policies)) return;
			await new Promise(x => setTimeout(x, 10));
		}
		assert.fail('timed out waiting for role policies');
	}

	test('canFollow が無効でもフォロー解除はできる', async () => {
		const user = await signup({ username: 'cannot_follow_user' });
		const followee = await signup({ username: 'cannot_follow_target' });
		const otherFollowee = await signup({ username: 'cannot_follow_other' });

		const initialFollow = await api('following/create', { userId: followee.id }, user);
		assert.strictEqual(initialFollow.status, 200);

		const createdRole = await role(root, { name: 'canFollowFalse' }, {
			canFollow: { useDefault: false, priority: 0, value: false },
		});
		assert.ok(createdRole.id);

		const assign = await api('admin/roles/assign', { userId: user.id, roleId: createdRole.id }, root);
		assert.strictEqual(assign.status, 204);
		await waitForPolicies(user, p => p.canFollow === false);

		const denied = await api('following/create', { userId: otherFollowee.id }, user);
		assert.strictEqual(denied.status, 403);
		assert.strictEqual(castAsError(denied.body as Record<string, unknown>).error.code, 'ROLE_PERMISSION_DENIED');

		const importDenied = await api('i/import-following', { fileId: '000000000000000000000000' }, user);
		assert.strictEqual(importDenied.status, 403);
		assert.strictEqual(castAsError(importDenied.body as Record<string, unknown>).error.code, 'ROLE_PERMISSION_DENIED');

		const unfollow = await api('following/delete', { userId: followee.id }, user);
		assert.strictEqual(unfollow.status, 200);

		await api('admin/roles/unassign', { userId: user.id, roleId: createdRole.id }, root);
		await waitForPolicies(user, p => p.canFollow === true);
		const allowed = await api('following/create', { userId: otherFollowee.id }, user);
		assert.strictEqual(allowed.status, 200);

		await api('admin/roles/delete', { roleId: createdRole.id }, root);
	});

	test('canFollow が無効な場合、コミュニティロールで制限を無効化できない', async () => {
		const user = await signup();
		const followee = await signup();
		const restrictiveRole = await role(root, { name: `canFollowFalseCommunity${randomString()}` }, {
			canFollow: { useDefault: false, priority: 0, value: false },
		});
		assert.ok(restrictiveRole.id);

		const assign = await api('admin/roles/assign', { userId: user.id, roleId: restrictiveRole.id }, root);
		assert.strictEqual(assign.status, 204);
		await waitForPolicies(user, p => p.canFollow === false);

		const community = await api('roles/add', {
			name: 'community bypass test',
			description: '',
			color: null,
			iconUrl: null,
			isPublic: true,
		}, user);
		assert.strictEqual(community.status, 200);
		const communityRole = community.body as { id: string };

		let meAfterAssign: Record<string, any> | null = null;
		for (let i = 0; i < 100; i++) {
			const me = await api('i', {}, user);
			if (me.status === 200 && (me.body as any).communityRoles?.some((role: { id: string }) => role.id === communityRole.id)) {
				meAfterAssign = me.body as Record<string, any>;
				break;
			}
			await new Promise(x => setTimeout(x, 10));
		}
		assert.ok(meAfterAssign, 'timed out waiting for community role assignment');
		assert.strictEqual((meAfterAssign as any).policies.canFollow, false);

		const denied = await api('following/create', { userId: followee.id }, user);
		assert.strictEqual(denied.status, 403);

		await api('admin/roles/delete', { roleId: communityRole.id }, root);
		await api('admin/roles/delete', { roleId: restrictiveRole.id }, root);
	});

	test('自動フォローバックが権限で失敗しても元のフォローは成功する', async () => {
		const follower = await signup();
		const followee = await signup();

		const update = await api('i/update', { autoFollowBack: true }, followee);
		assert.strictEqual(update.status, 200);

		const restrictiveRole = await role(root, { name: `autoFollowBackCanFollowFalse${randomString()}` }, {
			canFollow: { useDefault: false, priority: 0, value: false },
		});
		assert.ok(restrictiveRole.id);

		const assign = await api('admin/roles/assign', { userId: followee.id, roleId: restrictiveRole.id }, root);
		assert.strictEqual(assign.status, 204);
		await waitForPolicies(followee, p => p.canFollow === false);

		const follow = await api('following/create', { userId: followee.id }, follower);
		assert.strictEqual(follow.status, 200);

		const relation = await api('users/relation', { userId: followee.id }, follower);
		assert.strictEqual(relation.status, 200);
		assert.strictEqual((relation.body as any)[0].isFollowing, true);

		const reverseRelation = await api('users/relation', { userId: follower.id }, followee);
		assert.strictEqual(reverseRelation.status, 200);
		assert.strictEqual((reverseRelation.body as any)[0].isFollowing, false);

		await api('admin/roles/delete', { roleId: restrictiveRole.id }, root);
	});

	test('root は canFollow を持たなくてもフォローできる', async () => {
		const followee = await signup({ username: 'root_follow_target' });
		const createdRole = await role(root, { name: 'rootCanFollowFalse' }, {
			canFollow: { useDefault: false, priority: 0, value: false },
		});
		assert.ok(createdRole.id);

		const assign = await api('admin/roles/assign', { userId: root.id, roleId: createdRole.id }, root);
		assert.strictEqual(assign.status, 204);
		await waitForPolicies(root, p => p.canFollow === false);

		const res = await api('following/create', { userId: followee.id }, root);
		assert.strictEqual(res.status, 200);

		await api('admin/roles/unassign', { userId: root.id, roleId: createdRole.id }, root);
		await api('admin/roles/delete', { roleId: createdRole.id }, root);
	});
});
