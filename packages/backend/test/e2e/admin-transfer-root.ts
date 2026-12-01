/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'node:assert';
import { beforeAll, describe, test } from 'vitest';
import * as OTPAuth from 'otpauth';
import { MiModerationLog, MiUser } from '@/models/_.js';
import { api, initTestDb, role, sendEnvUpdateRequest, signup } from '../utils.js';
import type * as misskey from 'misskey-js';

describe('admin/transfer-root', () => {
	let root: misskey.entities.SignupResponse;

	beforeAll(async () => {
		// 最初のユーザーは root になる
		root = await signup({ username: 'root_transfer_root' });
		await waitForRootUserId(root, root.id);
	}, 1000 * 60 * 2);

	function otpToken(secret: string, timestamp?: number): string {
		return OTPAuth.TOTP.generate({
			secret: OTPAuth.Secret.fromBase32(secret),
			digits: 6,
			timestamp,
		});
	}

	async function waitForRootUserId(user: misskey.entities.SignupResponse, expected: string): Promise<void> {
		for (let i = 0; i < 1000; i++) {
			const res = await api('admin/meta', {}, user);
			if (res.status === 200 && res.body.rootUserId === expected) return;
			await new Promise(x => setTimeout(x, 10));
		}
		assert.fail('timed out waiting for root user id');
	}

	async function waitForAdminAccess(user: misskey.entities.SignupResponse): Promise<void> {
		for (let i = 0; i < 100; i++) {
			const res = await api('admin/meta', {}, user);
			if (res.status === 200) return;
			await new Promise(x => setTimeout(x, 10));
		}
		assert.fail('timed out waiting for admin access');
	}

	test('root はアクティブなローカルユーザーへ root 権限を移譲できる', async () => {
		const target = await signup({ username: 'transfer_root_target' });

		const initialMeta = await api('admin/meta', {}, root);
		assert.strictEqual(initialMeta.status, 200);
		assert.strictEqual(initialMeta.body.rootUserId, root.id);

		const res = await api('admin/transfer-root', { userId: target.id, password: 'test' }, root);
		assert.strictEqual(res.status, 200);
		assert.strictEqual(res.body.rootUserId, target.id);

		const newRootMeta = await api('admin/meta', {}, target);
		assert.strictEqual(newRootMeta.status, 200);
		assert.strictEqual(newRootMeta.body.rootUserId, target.id);

		const oldRootMeta = await api('admin/meta', {}, root);
		assert.strictEqual(oldRootMeta.status, 403);

		const restored = await api('admin/transfer-root', { userId: root.id, password: 'test' }, target);
		assert.strictEqual(restored.status, 200);
		assert.strictEqual(restored.body.rootUserId, root.id);

		const restoredRootMeta = await api('admin/meta', {}, root);
		assert.strictEqual(restoredRootMeta.status, 200);
	});

	test('Admin ロールだけでは root 権限を移譲できない', async () => {
		const adminUser = await signup({ username: 'transfer_root_admin' });
		const target = await signup({ username: 'tr_admin_target' });
		const adminRole = await role(root, { permissionGroup: 'Admin', name: 'Transfer Root Admin' });

		const assign = await api('admin/roles/assign', { userId: adminUser.id, roleId: adminRole.id }, root);
		assert.strictEqual(assign.status, 204);
		await waitForAdminAccess(adminUser);

		const res = await api('admin/transfer-root', { userId: target.id, password: 'test' }, adminUser);
		assert.strictEqual(res.status, 400);
		assert.strictEqual((res.body as any).error.code, 'ACCESS_DENIED');

		await api('admin/roles/unassign', { userId: adminUser.id, roleId: adminRole.id }, root);
		await api('admin/roles/delete', { roleId: adminRole.id }, root);
	});

	test('凍結済みユーザーへは root 権限を移譲できない', async () => {
		const target = await signup({ username: 'tr_suspended' });

		const suspend = await api('admin/suspend-user', { userId: target.id }, root);
		assert.strictEqual(suspend.status, 204);

		const res = await api('admin/transfer-root', { userId: target.id, password: 'test' }, root);
		assert.strictEqual(res.status, 400);
		assert.strictEqual((res.body as any).error.code, 'INVALID_TARGET_USER');
	});

	test('パスワードが一致しない場合は root 権限を移譲できない', async () => {
		const target = await signup({ username: 'tr_bad_password' });

		const res = await api('admin/transfer-root', { userId: target.id, password: 'wrong-password' }, root);
		assert.strictEqual(res.status, 400);
		assert.strictEqual((res.body as any).error.code, 'INCORRECT_PASSWORD');

		const meta = await api('admin/meta', {}, root);
		assert.strictEqual(meta.status, 200);
		assert.strictEqual(meta.body.rootUserId, root.id);
	});

	test('2FA有効時は token がないと root 権限を移譲できない', async () => {
		const target = await signup({ username: 'tr_2fa_target' });

		const register = await api('i/2fa/register', { password: 'test' }, root);
		assert.strictEqual(register.status, 200);

		const done = await api('i/2fa/done', { token: '000000' }, root);
		assert.strictEqual(done.status, 200);

		const missingToken = await api('admin/transfer-root', { userId: target.id, password: 'test' }, root);
		assert.strictEqual(missingToken.status, 403);
		assert.strictEqual((missingToken.body as any).error.code, 'AUTHENTICATION_FAILED');

		const meta = await api('admin/meta', {}, root);
		assert.strictEqual(meta.status, 200);
		assert.strictEqual(meta.body.rootUserId, root.id);

		const unregister = await api('i/2fa/unregister', { password: 'test', token: '000000' }, root);
		assert.strictEqual(unregister.status, 204);
	});

	test('同時に移譲が実行されても一方だけが成功する', async () => {
		const targetA = await signup({ username: 'tr_race_target_a' });
		const targetB = await signup({ username: 'tr_race_target_b' });

		const results = await Promise.all([
			api('admin/transfer-root', { userId: targetA.id, password: 'test' }, root),
			api('admin/transfer-root', { userId: targetB.id, password: 'test' }, root),
		]);
		const succeeded = results.filter(res => res.status === 200);
		const failed = results.filter(res => res.status !== 200);
		assert.strictEqual(succeeded.length, 1);
		assert.strictEqual(failed.length, 1);
		const failureCode = (failed[0].body as any).error.code;
		assert.ok(failureCode === 'ACCESS_DENIED' || failureCode === 'ROLE_PERMISSION_DENIED', failureCode);

		const winner = succeeded[0].body.rootUserId === targetA.id ? targetA : targetB;
		const restored = await api('admin/transfer-root', { userId: root.id, password: 'test' }, winner);
		assert.strictEqual(restored.status, 200);
		assert.strictEqual(restored.body.rootUserId, root.id);
	});

	test('2FA有効時は正しいTOTPで root 権限を移譲できる', async () => {
		const target = await signup({ username: 'tr_2fa_success' });
		await sendEnvUpdateRequest({ key: 'MISSKEY_TEST_CHECK_DUPLICATED_TOTP', value: '1' });

		try {
			const register = await api('i/2fa/register', { password: 'test' }, root);
			assert.strictEqual(register.status, 200);
			const secret = register.body.secret;

			const done = await api('i/2fa/done', { token: otpToken(secret) }, root);
			assert.strictEqual(done.status, 200);

			const nextStepTimestamp = (Math.floor(Date.now() / 30000) + 1) * 30000 + 1000;
			const res = await api('admin/transfer-root', { userId: target.id, password: 'test', token: otpToken(secret, nextStepTimestamp) }, root);
			assert.strictEqual(res.status, 200);
			assert.strictEqual(res.body.rootUserId, target.id);

			const restored = await api('admin/transfer-root', { userId: root.id, password: 'test' }, target);
			assert.strictEqual(restored.status, 200);
			assert.strictEqual(restored.body.rootUserId, root.id);
		} finally {
			await sendEnvUpdateRequest({ key: 'MISSKEY_TEST_CHECK_DUPLICATED_TOTP', value: '' });
			await api('i/2fa/unregister', { password: 'test', token: '000000' }, root);
		}
	});

	test('移行済みユーザーへは root 権限を移譲できない', async () => {
		const target = await signup({ username: 'tr_moved_target' });
		const db = await initTestDb(true);
		await db.getRepository(MiUser).update({ id: target.id }, { movedToUri: 'https://example.com/users/moved' });
		await db.destroy();

		const res = await api('admin/transfer-root', { userId: target.id, password: 'test' }, root);
		assert.strictEqual(res.status, 400);
		assert.strictEqual((res.body as any).error.code, 'INVALID_TARGET_USER');
	});

	test('退会してもモデレーションログはsystem.actorへ付け替えられて残る', async () => {
		const target = await signup({ username: 'tr_modlog_target' });
		const db = await initTestDb(true);
		try {
			await db.getRepository(MiModerationLog).insert({
				id: 'modlogpreservation00000001',
				userId: target.id,
				type: 'updateServerSettings',
				info: {},
			});

			const res = await api('admin/delete-account', { userId: target.id }, root);
			assert.strictEqual(res.status, 204);

			const log = await db.getRepository(MiModerationLog).findOneByOrFail({ id: 'modlogpreservation00000001' });
			assert.notStrictEqual(log.userId, target.id);
			assert.strictEqual(log.info.originalModeratorId, target.id);
			assert.strictEqual(log.info.originalModeratorUsername, target.username);
			assert.strictEqual(log.info.originalModeratorHost, null);

			const actor = await db.getRepository(MiUser).findOneByOrFail({ id: log.userId });
			assert.strictEqual(actor.username, 'system.actor');
		} finally {
			await db.destroy();
		}
	});
});
