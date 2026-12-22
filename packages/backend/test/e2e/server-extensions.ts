/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { beforeAll, describe, test } from 'vitest';
import { api, initTestDb, signup } from '../utils.js';
import type * as misskey from 'misskey-js';

type ModerationLogEntry = {
	id: string;
	info: {
		before?: Record<string, unknown>;
		after?: Record<string, unknown>;
	};
};

type ProvidedClientExtension = {
	id: string;
	type: 'css' | 'plugin';
	name: string;
	description?: string | null;
	author?: string | null;
	version: string;
	source: string;
	featured: boolean;
	published: boolean;
};

const PROVIDED_EXTENSION_METADATA_KEYS = [
	'author',
	'description',
	'featured',
	'id',
	'name',
	'published',
	'type',
	'updatedAt',
	'version',
];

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

	async function setExtensions(extensions: ProvidedClientExtension[]): Promise<void> {
		const meta = await api('admin/meta', {}, admin);
		assert.strictEqual(meta.status, 200, JSON.stringify(meta.body));
		const res = await api('admin/update-meta', {
			providedClientExtensions: extensions,
			expectedProvidedClientExtensionsRevision: meta.body.providedClientExtensionsRevision,
		}, admin);
		assert.strictEqual(res.status, 204, JSON.stringify(res.body));
	}

	async function fetchExtensionLogs(): Promise<ModerationLogEntry[]> {
		const res = await api('admin/show-moderation-logs', {
			type: 'updateServerSettings',
			limit: 100,
		}, admin);
		assert.strictEqual(res.status, 200, JSON.stringify(res.body));
		const logs = res.body as unknown as ModerationLogEntry[];
		return logs.filter(log =>
			Array.isArray(log.info.before?.providedClientExtensions) ||
			Array.isArray(log.info.after?.providedClientExtensions),
		);
	}

	async function waitForExtensionLogs(minCount: number, predicate?: (logs: ModerationLogEntry[]) => boolean): Promise<ModerationLogEntry[]> {
		for (let i = 0; i < 100; i++) {
			const logs = await fetchExtensionLogs();
			if (logs.length >= minCount && (predicate == null || predicate(logs))) return logs;
			await new Promise(resolve => setTimeout(resolve, 50));
		}
		assert.fail('timed out waiting for moderation logs');
	}

	test('未認証では取得できない', async () => {
		const res = await api('server-extensions', {});
		assert.strictEqual(res.status, 401);
		assert.strictEqual((res.body as any).error.code, 'CREDENTIAL_REQUIRED');
	});

	test('admin/update-meta で登録でき admin/meta に返る', async () => {
		await setExtensions([]);
		const initialMeta = await api('admin/meta', {}, admin);
		assert.strictEqual(initialMeta.status, 200, JSON.stringify(initialMeta.body));
		assert.match(initialMeta.body.providedClientExtensionsRevision, /^[0-9a-f]{64}$/);

		const update = await api('admin/update-meta', {
			providedClientExtensions: [publishedCss, unpublishedPlugin],
			expectedProvidedClientExtensionsRevision: initialMeta.body.providedClientExtensionsRevision,
		}, admin);
		assert.strictEqual(update.status, 204, JSON.stringify(update.body));

		const meta = await api('admin/meta', {}, admin);
		assert.strictEqual(meta.status, 200);
		assert.strictEqual(meta.body.providedClientExtensions.length, 2);
		assert.strictEqual(meta.body.providedClientExtensions[0].id, publishedCss.id);
		assert.ok(meta.body.providedClientExtensions[0].updatedAt);
		assert.notStrictEqual(meta.body.providedClientExtensionsRevision, initialMeta.body.providedClientExtensionsRevision);
	});

	test('ログイン済みユーザーには公開済みだけ配布される', async () => {
		await setExtensions([publishedCss, unpublishedPlugin]);
		const res = await api('server-extensions', {}, user);
		assert.strictEqual(res.status, 200, JSON.stringify(res.body));
		assert.strictEqual(res.body.length, 1);
		assert.strictEqual(res.body[0].id, publishedCss.id);
		assert.strictEqual(res.body[0].source, publishedCss.source);
		assert.strictEqual(res.body[0].featured, true);
	});

	test('公開metaにはソースを含むカタログを出さない', async () => {
		await setExtensions([publishedCss, unpublishedPlugin]);
		const res = await api('meta', {});
		assert.strictEqual(res.status, 200);
		assert.strictEqual((res.body as Record<string, unknown>).providedClientExtensions, undefined);
	});

	test('revision を指定しない更新は拒否される', async () => {
		await setExtensions([publishedCss, unpublishedPlugin]);
		const before = await api('admin/meta', {}, admin);
		const res = await api('admin/update-meta', {
			providedClientExtensions: [
				{ ...publishedCss, source: 'body { --server-extension-test: rejected; }' },
				unpublishedPlugin,
			],
		}, admin);
		assert.strictEqual(res.status, 400, JSON.stringify(res.body));
		assert.strictEqual((res.body as any).error.code, 'CONFLICTING_PROVIDED_CLIENT_EXTENSIONS');

		const after = await api('admin/meta', {}, admin);
		assert.strictEqual(after.body.providedClientExtensionsRevision, before.body.providedClientExtensionsRevision);
	});

	test('最新の revision なら更新でき、古い revision は拒否される', async () => {
		await setExtensions([publishedCss, unpublishedPlugin]);
		const before = await api('admin/meta', {}, admin);
		const revision = before.body.providedClientExtensionsRevision;

		const updated = await api('admin/update-meta', {
			providedClientExtensions: [
				{ ...publishedCss, version: '1.0.1' },
				unpublishedPlugin,
			],
			expectedProvidedClientExtensionsRevision: revision,
		}, admin);
		assert.strictEqual(updated.status, 204, JSON.stringify(updated.body));

		const after = await api('admin/meta', {}, admin);
		assert.notStrictEqual(after.body.providedClientExtensionsRevision, revision);

		const stale = await api('admin/update-meta', {
			providedClientExtensions: [publishedCss, unpublishedPlugin],
			expectedProvidedClientExtensionsRevision: revision,
		}, admin);
		assert.strictEqual(stale.status, 400, JSON.stringify(stale.body));
		assert.strictEqual((stale.body as any).error.code, 'CONFLICTING_PROVIDED_CLIENT_EXTENSIONS');

		const finalMeta = await api('admin/meta', {}, admin);
		assert.strictEqual(finalMeta.body.providedClientExtensionsRevision, after.body.providedClientExtensionsRevision);
	});

	test('同じ revision からの並行保存は片方だけ成功し、もう片方は競合になる', async () => {
		await setExtensions([publishedCss, unpublishedPlugin]);
		const before = await api('admin/meta', {}, admin);
		const revision = before.body.providedClientExtensionsRevision;

		const [first, second] = await Promise.all([
			api('admin/update-meta', {
				providedClientExtensions: [
					{ ...publishedCss, version: '1.0.2' },
					unpublishedPlugin,
				],
				expectedProvidedClientExtensionsRevision: revision,
			}, admin),
			api('admin/update-meta', {
				providedClientExtensions: [
					{ ...publishedCss, version: '1.0.3' },
					unpublishedPlugin,
				],
				expectedProvidedClientExtensionsRevision: revision,
			}, admin),
		]);

		const statuses = [first.status, second.status].sort();
		assert.deepStrictEqual(statuses, [204, 400]);
		const conflict = first.status === 400 ? first : second;
		assert.strictEqual((conflict.body as any).error.code, 'CONFLICTING_PROVIDED_CLIENT_EXTENSIONS');
	});

	test('内容が変わった項目だけ updatedAt が更新される', async () => {
		await setExtensions([publishedCss, unpublishedPlugin]);
		const before = await api('admin/meta', {}, admin);
		const beforeCss = before.body.providedClientExtensions.find((x: any) => x.id === publishedCss.id);
		const beforePlugin = before.body.providedClientExtensions.find((x: any) => x.id === unpublishedPlugin.id);

		await new Promise(resolve => setTimeout(resolve, 10));
		const update = await api('admin/update-meta', {
			providedClientExtensions: [
				{ ...publishedCss, version: '1.0.1', source: 'body { --server-extension-test: 2; }' },
				unpublishedPlugin,
			],
			expectedProvidedClientExtensionsRevision: before.body.providedClientExtensionsRevision,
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

	test('監査ログの before/after に拡張の source は含まれない', async () => {
		const auditCss = { ...publishedCss, version: '9.9.9', source: 'body { --server-extension-test: audit; }' };
		await setExtensions([]);
		const beforeLogs = await fetchExtensionLogs();
		await setExtensions([auditCss, unpublishedPlugin]);
		const hasAuditLog = (logs: ModerationLogEntry[]) => logs.some(log => {
			const catalog = log.info.after?.providedClientExtensions;
			return Array.isArray(catalog) && catalog.some(extension => {
				if (extension == null || typeof extension !== 'object') return false;
				const item = extension as Record<string, unknown>;
				return item.id === auditCss.id && item.version === auditCss.version;
			});
		});
		const logs = await waitForExtensionLogs(beforeLogs.length + 1, hasAuditLog);
		assert.ok(logs.length >= beforeLogs.length + 1);
		let hasNonEmptyCatalog = false;

		for (const log of logs) {
			for (const phase of ['before', 'after'] as const) {
				const entry = log.info[phase];
				assert.ok(entry != null);
				assert.strictEqual(Object.hasOwn(entry, 'serverOpenAIDestinationKey'), false);
				assert.strictEqual(Object.hasOwn(entry, 'capSecretKey'), false);

				const catalog = entry.providedClientExtensions;
				assert.ok(Array.isArray(catalog));
				if (catalog.length > 0) hasNonEmptyCatalog = true;
				for (const extension of catalog) {
					const item = extension as Record<string, unknown>;
					assert.strictEqual(Object.hasOwn(item, 'source'), false);
					assert.deepStrictEqual(Object.keys(item).sort(), PROVIDED_EXTENSION_METADATA_KEYS);
				}
			}

			const serialized = JSON.stringify(log.info);
			assert.strictEqual(serialized.includes('--server-extension-test'), false);
			assert.strictEqual(serialized.includes('/// @ 1.0.0'), false);
		}

		assert.ok(hasNonEmptyCatalog);
	});
});
