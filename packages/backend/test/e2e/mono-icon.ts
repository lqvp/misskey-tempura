/*
 * SPDX-FileCopyrightText: chan-mai
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { beforeAll, describe, test } from 'vitest';
import { api, castAsError, randomString, role, signup, uploadFile } from '../utils.js';
import type * as misskey from 'misskey-js';

describe('mono icon', () => {
	let root: misskey.entities.SignupResponse;

	beforeAll(async () => {
		root = await signup({ username: 'root_mono_icon' });
	}, 1000 * 60 * 2);

	async function waitForPolicies(user: misskey.entities.SignupResponse, predicate: (policies: Record<string, unknown>) => boolean): Promise<void> {
		for (let i = 0; i < 100; i++) {
			const me = await api('i', {}, user);
			if (me.status === 200 && predicate(me.body!.policies)) return;
			const { promise, resolve } = Promise.withResolvers<void>();
			setTimeout(resolve, 10);
			await promise;
		}
		assert.fail('timed out waiting for role policies');
	}

	async function assignRole(user: misskey.entities.SignupResponse, policies: Record<string, { useDefault: boolean; priority: number; value: unknown }>): Promise<string> {
		const createdRole = await role(root, { name: `monoIcon${randomString()}` }, policies);
		assert.ok(createdRole.id);

		const assign = await api('admin/roles/assign', { userId: user.id, roleId: createdRole.id }, root);
		assert.strictEqual(assign.status, 204);

		const expected = Object.entries(policies).map(([key, policy]) => [key, policy.value] as const);
		await waitForPolicies(user, p => expected.every(([key, value]) => p[key] === value));

		return createdRole.id;
	}

	async function unassignRole(user: misskey.entities.SignupResponse, roleId: string): Promise<void> {
		await api('admin/roles/unassign', { userId: user.id, roleId }, root);
		await api('admin/roles/delete', { roleId }, root);
	}

	const errorCode = (body: unknown): string | undefined => castAsError(body as Record<string, unknown>).error.code;

	const fileCount = async (user: misskey.entities.SignupResponse): Promise<number> => {
		const res = await api('drive/files', { limit: 100 }, user);
		assert.strictEqual(res.status, 200);
		return res.body!.length;
	};

	const forceMonoIconPolicy = {
		forceMonoIcon: { useDefault: false, priority: 0, value: true },
	};

	test('forceMonoIconが無効なら任意のアイコンを設定・解除できる', async () => {
		const user = await signup({ username: 'mono_icon_default' });

		const file = (await uploadFile(user)).body!;
		const set = await api('i/update', { avatarId: file.id }, user);
		assert.strictEqual(set.status, 200);
		assert.strictEqual(set.body!.avatarId, file.id);

		const clear = await api('i/update', { avatarId: null }, user);
		assert.strictEqual(clear.status, 200);
		assert.strictEqual(clear.body!.avatarId, null);

		const palette = await api('i/mono-icon-palette', {}, user);
		assert.strictEqual(palette.status, 403);
		assert.strictEqual(errorCode(palette.body), 'RESTRICTED_BY_ROLE');

		const applied = await api('i/apply-mono-icon', {}, user);
		assert.strictEqual(applied.status, 403);
		assert.strictEqual(errorCode(applied.body), 'RESTRICTED_BY_ROLE');
	});

	test('forceMonoIconが有効なら任意のアイコンは拒否されバナーは許可される', async () => {
		const user = await signup({ username: 'mono_icon_forced' });
		const roleId = await assignRole(user, forceMonoIconPolicy);

		try {
			const file = (await uploadFile(user)).body!;

			const deniedSet = await api('i/update', { avatarId: file.id }, user);
			assert.strictEqual(deniedSet.status, 403);
			assert.strictEqual(errorCode(deniedSet.body), 'MONO_ICON_ENFORCED');

			const deniedClear = await api('i/update', { avatarId: null }, user);
			assert.strictEqual(deniedClear.status, 403);
			assert.strictEqual(errorCode(deniedClear.body), 'MONO_ICON_ENFORCED');

			const banner = (await uploadFile(user)).body!;
			const setBanner = await api('i/update', { bannerId: banner.id }, user);
			assert.strictEqual(setBanner.status, 200);
			assert.strictEqual(setBanner.body!.bannerId, banner.id);

			const clearBanner = await api('i/update', { bannerId: null }, user);
			assert.strictEqual(clearBanner.status, 200);
			assert.strictEqual(clearBanner.body!.bannerId, null);
		} finally {
			await unassignRole(user, roleId);
		}
	});

	test('i/apply-mono-iconで単色アイコンを設定でき同じ色ではファイルが増えない', async () => {
		const user = await signup({ username: 'mono_icon_apply' });
		const roleId = await assignRole(user, forceMonoIconPolicy);

		try {
			const palette = await api('i/mono-icon-palette', {}, user);
			assert.strictEqual(palette.status, 200);
			assert.strictEqual(palette.body!.colors.length, 12);
			assert.match(palette.body!.initial, /^#[0-9a-f]{6}$/);
			for (const color of palette.body!.colors) {
				assert.match(color, /^#[0-9a-f]{6}$/);
			}

			const before = await fileCount(user);

			const applied = await api('i/apply-mono-icon', { color: '#AABBCC' }, user);
			assert.strictEqual(applied.status, 200);
			assert.ok(applied.body!.avatarId != null);
			assert.ok(applied.body!.avatarUrl != null);
			assert.ok(applied.body!.avatarBlurhash != null);

			const avatarId = applied.body!.avatarId;
			const afterFirst = await fileCount(user);
			assert.strictEqual(afterFirst, before + 1);

			const reapplied = await api('i/apply-mono-icon', { color: '#aabbcc' }, user);
			assert.strictEqual(reapplied.status, 200);
			assert.strictEqual(reapplied.body!.avatarId, avatarId);
			assert.strictEqual(await fileCount(user), afterFirst);

			const random = await api('i/apply-mono-icon', {}, user);
			assert.strictEqual(random.status, 200);
			assert.ok(random.body!.avatarId != null);
		} finally {
			await unassignRole(user, roleId);
		}
	});

	test('onlyIfUnsetが有効なら設定済みのアイコンを上書きしない', async () => {
		const user = await signup({ username: 'mono_icon_unset' });
		const roleId = await assignRole(user, forceMonoIconPolicy);

		try {
			const first = await api('i/apply-mono-icon', { color: '#123456' }, user);
			assert.strictEqual(first.status, 200);

			const avatarId = first.body!.avatarId;
			assert.ok(avatarId != null);
			const count = await fileCount(user);

			const skipped = await api('i/apply-mono-icon', { color: '#654321', onlyIfUnset: true }, user);
			assert.strictEqual(skipped.status, 200);
			assert.strictEqual(skipped.body!.avatarId, avatarId);
			assert.strictEqual(await fileCount(user), count);

			const me = await api('i', {}, user);
			assert.strictEqual(me.body!.avatarId, avatarId);
		} finally {
			await unassignRole(user, roleId);
		}
	});

	test('onlyIfUnsetが有効でも未設定ならアイコンを設定する', async () => {
		const user = await signup({ username: 'mono_icon_empty' });
		const roleId = await assignRole(user, forceMonoIconPolicy);

		try {
			const applied = await api('i/apply-mono-icon', { color: '#0000ff', onlyIfUnset: true }, user);
			assert.strictEqual(applied.status, 200);
			assert.ok(applied.body!.avatarId != null);
		} finally {
			await unassignRole(user, roleId);
		}
	});

	test('forceMonoIconが有効なら現在のアイコンは削除できないが他のファイルは削除できる', async () => {
		const user = await signup({ username: 'mono_icon_delete' });
		const roleId = await assignRole(user, forceMonoIconPolicy);

		try {
			const applied = await api('i/apply-mono-icon', { color: '#ABCDEF' }, user);
			assert.strictEqual(applied.status, 200);
			const avatarId = applied.body!.avatarId!;

			const denied = await api('drive/files/delete', { fileId: avatarId }, user);
			assert.strictEqual(denied.status, 400);
			assert.strictEqual(errorCode(denied.body), 'CANNOT_DELETE_MONO_ICON_AVATAR');

			const deniedByAdmin = await api('drive/files/delete', { fileId: avatarId }, root);
			assert.strictEqual(deniedByAdmin.status, 400);
			assert.strictEqual(errorCode(deniedByAdmin.body), 'CANNOT_DELETE_MONO_ICON_AVATAR');

			const other = (await uploadFile(user)).body!;
			const deleted = await api('drive/files/delete', { fileId: other.id }, user);
			assert.strictEqual(deleted.status, 204);

			const deleteAll = await api('admin/delete-all-files-of-a-user', { userId: user.id }, root);
			assert.strictEqual(deleteAll.status, 204);

			const me = await api('i', {}, user);
			assert.strictEqual(me.body!.avatarId, avatarId);
		} finally {
			await unassignRole(user, roleId);
		}
	});

	test('別の色を経由して前の色に戻すと新しいファイルが作られる', async () => {
		const user = await signup({ username: 'mono_icon_reuse' });
		const roleId = await assignRole(user, forceMonoIconPolicy);

		try {
			const before = await fileCount(user);

			const first = await api('i/apply-mono-icon', { color: '#112233' }, user);
			assert.strictEqual(first.status, 200);
			const firstId = first.body!.avatarId!;
			assert.ok(firstId != null);
			assert.strictEqual(await fileCount(user), before + 1);

			const same = await api('i/apply-mono-icon', { color: '#112233' }, user);
			assert.strictEqual(same.status, 200);
			assert.strictEqual(same.body!.avatarId, firstId);
			assert.strictEqual(await fileCount(user), before + 1);

			const other = await api('i/apply-mono-icon', { color: '#445566' }, user);
			assert.strictEqual(other.status, 200);
			const otherId = other.body!.avatarId!;
			assert.notStrictEqual(otherId, firstId);
			assert.strictEqual(await fileCount(user), before + 2);

			const back = await api('i/apply-mono-icon', { color: '#112233' }, user);
			assert.strictEqual(back.status, 200);
			const backId = back.body!.avatarId!;
			assert.notStrictEqual(backId, firstId);
			assert.notStrictEqual(backId, otherId);
			assert.strictEqual(await fileCount(user), before + 3);
		} finally {
			await unassignRole(user, roleId);
		}
	});

	test('削除と単色アイコンの適用が競合してもアイコンが外れない', async () => {
		const user = await signup({ username: 'mono_icon_race' });
		const roleId = await assignRole(user, forceMonoIconPolicy);

		try {
			for (let i = 0; i < 3; i++) {
				const reusableColor = `#${(0x112233 + i * 0x0a0b0c).toString(16).padStart(6, '0')}`;
				const otherColor = `#${(0x445566 + i * 0x0a0b0c).toString(16).padStart(6, '0')}`;

				const previous = await api('i/apply-mono-icon', { color: reusableColor }, user);
				assert.strictEqual(previous.status, 200);
				const previousFileId = previous.body!.avatarId!;
				assert.ok(previousFileId != null);

				const other = await api('i/apply-mono-icon', { color: otherColor }, user);
				assert.strictEqual(other.status, 200);
				assert.notStrictEqual(other.body!.avatarId, previousFileId);

				const [deleted, applied] = await Promise.all([
					api('drive/files/delete', { fileId: previousFileId }, user),
					api('i/apply-mono-icon', { color: reusableColor }, user),
				]);

				assert.strictEqual(deleted.status, 204);
				assert.strictEqual(applied.status, 200);

				const avatarId = applied.body!.avatarId;
				assert.ok(avatarId != null);
				assert.notStrictEqual(avatarId, previousFileId);

				const me = await api('i', {}, user);
				assert.strictEqual(me.body!.avatarId, avatarId);

				const shown = await api('drive/files/show', { fileId: avatarId }, user);
				assert.strictEqual(shown.status, 200);
			}
		} finally {
			await unassignRole(user, roleId);
		}
	});

	test('canUpdateBioMediaが無効でも単色アイコンは適用でき任意のアイコンは拒否される', async () => {
		const user = await signup({ username: 'mono_icon_no_bio' });
		const roleId = await assignRole(user, {
			...forceMonoIconPolicy,
			canUpdateBioMedia: { useDefault: false, priority: 0, value: false },
		});

		try {
			const applied = await api('i/apply-mono-icon', { color: '#0f0f0f' }, user);
			assert.strictEqual(applied.status, 200);
			assert.ok(applied.body!.avatarId != null);

			const file = (await uploadFile(user)).body!;
			const denied = await api('i/update', { avatarId: file.id }, user);
			assert.strictEqual(denied.status, 403);
			assert.strictEqual(errorCode(denied.body), 'MONO_ICON_ENFORCED');
		} finally {
			await unassignRole(user, roleId);
		}
	});
});
