/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { beforeAll, describe, test } from 'vitest';
import { api, initTestDb, signup } from '../utils.js';
import type * as misskey from 'misskey-js';

describe('server-extensions', () => {
	let admin: misskey.entities.SignupResponse;
	let user: misskey.entities.SignupResponse;

	const publishedCss = {
		id: 'server-css',
		type: 'css',
		name: 'Server CSS',
		description: 'server-provided CSS',
		author: 'admin',
		version: '1.0.0',
		source: 'body { --server-extension-test: 1; }',
		featured: true,
		published: true,
	} as const;

	const unpublishedPlugin = {
		id: 'server-plugin',
		type: 'plugin',
		name: 'Server plugin',
		description: null,
		author: 'admin',
		version: '1.0.0',
		source: '/// @ 1.0.0',
		featured: false,
		published: false,
	} as const;

	beforeAll(async () => {
		const db = await initTestDb(true);
		admin = await signup({ username: 'admin_server_ext' });
		user = await signup({ username: 'user_server_ext' });
		await db.destroy();
	}, 1000 * 60 * 2);

	test('未認証では取得できない', async () => {
		const res = await api('server-extensions', {});
		assert.strictEqual(res.status, 401);
		assert.strictEqual((res.body as any).error.code, 'CREDENTIAL_REQUIRED');
	});

	test('admin/update-meta で登録でき admin/meta に返る', async () => {
		const update = await api('admin/update-meta', {
			providedClientExtensions: [publishedCss, unpublishedPlugin],
		}, admin);
		assert.strictEqual(update.status, 204, JSON.stringify(update.body));

		const meta = await api('admin/meta', {}, admin);
		assert.strictEqual(meta.status, 200);
		assert.strictEqual(meta.body.providedClientExtensions.length, 2);
		assert.strictEqual(meta.body.providedClientExtensions[0].id, publishedCss.id);
		assert.ok(meta.body.providedClientExtensions[0].updatedAt);
	});

	test('ログイン済みユーザーには公開済みだけ配布される', async () => {
		const res = await api('server-extensions', {}, user);
		assert.strictEqual(res.status, 200, JSON.stringify(res.body));
		assert.strictEqual(res.body.length, 1);
		assert.strictEqual(res.body[0].id, publishedCss.id);
		assert.strictEqual(res.body[0].source, publishedCss.source);
		assert.strictEqual(res.body[0].featured, true);
	});

	test('公開metaにはソースを含むカタログを出さない', async () => {
		const res = await api('meta', {});
		assert.strictEqual(res.status, 200);
		assert.strictEqual((res.body as Record<string, unknown>).providedClientExtensions, undefined);
	});

	test('内容が変わった項目だけ updatedAt が更新される', async () => {
		const before = await api('admin/meta', {}, admin);
		const beforeCss = before.body.providedClientExtensions.find((x: any) => x.id === publishedCss.id);
		const beforePlugin = before.body.providedClientExtensions.find((x: any) => x.id === unpublishedPlugin.id);

		await new Promise(resolve => setTimeout(resolve, 10));
		const update = await api('admin/update-meta', {
			providedClientExtensions: [
				{ ...publishedCss, source: 'body { --server-extension-test: 2; }' },
				unpublishedPlugin,
			],
		}, admin);
		assert.strictEqual(update.status, 204, JSON.stringify(update.body));

		const after = await api('admin/meta', {}, admin);
		const afterCss = after.body.providedClientExtensions.find((x: any) => x.id === publishedCss.id);
		const afterPlugin = after.body.providedClientExtensions.find((x: any) => x.id === unpublishedPlugin.id);
		assert.ok(afterCss != null && beforeCss != null);
		assert.ok(afterPlugin != null && beforePlugin != null);
		assert.notStrictEqual(afterCss.updatedAt, beforeCss.updatedAt);
		assert.strictEqual(afterPlugin.updatedAt, beforePlugin.updatedAt);
	});
});
