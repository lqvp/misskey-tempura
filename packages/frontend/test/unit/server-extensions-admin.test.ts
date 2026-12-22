/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, assert, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, type RenderResult } from '@testing-library/vue';
import { directives } from '@/directives/index.js';
import { components } from '@/components/index.js';
import { i18n } from '@/i18n.js';
import ServerExtensionsSettings from '@/pages/admin/tempura/sections/ServerExtensionsSettings.vue';

const h = vi.hoisted(() => ({
	parsePluginMetaMock: vi.fn(),
	apiWithDialogMock: vi.fn(),
	alertMock: vi.fn(),
	misskeyApiMock: vi.fn(),
	fetchInstanceMock: vi.fn(() => Promise.resolve()),
}));

vi.mock('@/plugin.js', () => ({
	parsePluginMeta: h.parsePluginMetaMock,
}));
vi.mock('@/os.js', async (importOriginal) => ({
	...(await importOriginal() as Record<string, unknown>),
	apiWithDialog: h.apiWithDialogMock,
	alert: h.alertMock,
}));
vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: h.misskeyApiMock,
}));
vi.mock('@/instance.js', async (importOriginal) => ({
	...(await importOriginal() as Record<string, unknown>),
	fetchInstance: h.fetchInstanceMock,
}));
// v-panel ディレクティブが参照するコンパイル済みテーマの最小モック
vi.mock('@/theme.js', async (importOriginal) => {
	const actual = await importOriginal() as Record<string, unknown>;
	const themeManager = (actual as { themeManager: Record<string, unknown> }).themeManager;
	return {
		...actual,
		themeManager: new Proxy(themeManager, {
			get(target, prop, receiver) {
				if (prop === 'currentCompiledTheme') return { panel: 'transparent' };
				return Reflect.get(target, prop, receiver);
			},
		}),
	};
});

function makeMeta(overrides: Record<string, unknown> = {}) {
	return {
		providedClientExtensions: [
			{
				id: 'ext-1',
				type: 'plugin',
				name: 'Old Name',
				description: null,
				author: null,
				version: '1.0.0',
				source: '/// @ 1.0.0\n',
				featured: false,
				published: false,
				updatedAt: '2026-01-01T00:00:00.000Z',
			},
		],
		providedClientExtensionsRevision: 'rev-1',
		...overrides,
	} as any;
}

async function mountPage(meta = makeMeta()): Promise<RenderResult> {
	const page = render(ServerExtensionsSettings, {
		props: { meta },
		global: { directives, components },
	});
	const header = page.container.querySelector<HTMLElement>('[data-testid="folder-header"]');
	assert.exists(header, 'フォルダヘッダが存在する');
	await fireEvent.click(header!);
	await vi.waitFor(() => {
		expect(page.container.querySelector('textarea')).toBeTruthy();
	});
	return page;
}

async function clickSave(page: RenderResult) {
	const button = [...page.container.querySelectorAll<HTMLButtonElement>('button')]
		.find(x => (x.textContent ?? '').includes(i18n.ts.save));
	assert.exists(button, '保存ボタンが存在する');
	await fireEvent.click(button!);
}

describe('サーバー拡張の管理画面', () => {
	beforeEach(() => {
		h.parsePluginMetaMock.mockReset();
		h.apiWithDialogMock.mockReset().mockResolvedValue(undefined);
		h.alertMock.mockReset().mockResolvedValue(undefined);
		h.misskeyApiMock.mockReset();
		h.fetchInstanceMock.mockReset().mockResolvedValue(undefined);
	});

	afterEach(() => {
		cleanup();
	});

	test('プラグインのメタ情報を解析・trim してから必須項目を検証する', async () => {
		h.parsePluginMetaMock.mockResolvedValue({
			name: '   ',
			version: '2.0.0',
			author: 'admin',
			description: null,
			permissions: [],
		});
		const page = await mountPage();

		await clickSave(page);

		await vi.waitFor(() => {
			expect(h.alertMock).toHaveBeenCalledWith({
				type: 'error',
				text: i18n.ts._serverExtensions.invalidItems,
			});
		});
		expect(h.apiWithDialogMock).not.toHaveBeenCalled();
	});

	test('保存時にカタログの版を送り、保存後はサーバー確定値を再取得して使う', async () => {
		h.parsePluginMetaMock.mockResolvedValue({
			name: ' Updated Name ',
			version: '2.0.0',
			author: ' admin ',
			description: ' description ',
			permissions: ['read:account'],
		});
		const refreshedMeta = makeMeta({
			providedClientExtensions: [
				{
					id: 'ext-1',
					type: 'plugin',
					name: 'Updated Name',
					description: 'description',
					author: 'admin',
					version: '2.0.0',
					source: '/// @ 1.0.0\n',
					featured: false,
					published: false,
					updatedAt: '2026-01-02T00:00:00.000Z',
				},
			],
			providedClientExtensionsRevision: 'rev-2',
		});
		h.misskeyApiMock.mockResolvedValue(refreshedMeta);
		const page = await mountPage();

		await clickSave(page);

		await vi.waitFor(() => {
			expect(h.apiWithDialogMock).toHaveBeenCalledWith('admin/update-meta', {
				providedClientExtensions: [
					expect.objectContaining({
						id: 'ext-1',
						name: 'Updated Name',
						version: '2.0.0',
						author: 'admin',
						description: 'description',
						updatedAt: '2026-01-01T00:00:00.000Z',
					}),
				],
				expectedProvidedClientExtensionsRevision: 'rev-1',
			}, undefined);
		});
		await vi.waitFor(() => {
			expect(h.misskeyApiMock).toHaveBeenCalledWith('admin/meta');
			expect(h.fetchInstanceMock).toHaveBeenCalledWith(true);
		});

		h.apiWithDialogMock.mockClear();
		await clickSave(page);

		await vi.waitFor(() => {
			expect(h.apiWithDialogMock).toHaveBeenCalledWith('admin/update-meta', {
				providedClientExtensions: [
					expect.objectContaining({
						id: 'ext-1',
						updatedAt: '2026-01-02T00:00:00.000Z',
					}),
				],
				expectedProvidedClientExtensionsRevision: 'rev-2',
			}, undefined);
		});
	});

	test('保存後の再取得に失敗したら警告を出し、再試行で復旧できる', async () => {
		h.parsePluginMetaMock.mockResolvedValue({
			name: 'Updated Name',
			version: '2.0.0',
			author: 'admin',
			description: null,
			permissions: ['read:account'],
		});
		const refreshedMeta = makeMeta({
			providedClientExtensions: [
				{
					id: 'ext-1',
					type: 'plugin',
					name: 'Updated Name',
					description: null,
					author: 'admin',
					version: '2.0.0',
					source: '/// @ 1.0.0\n',
					featured: false,
					published: false,
					updatedAt: '2026-01-02T00:00:00.000Z',
				},
			],
			providedClientExtensionsRevision: 'rev-2',
		});
		h.misskeyApiMock
			.mockRejectedValueOnce(new Error('network'))
			.mockResolvedValue(refreshedMeta);
		const page = await mountPage();

		await clickSave(page);

		await vi.waitFor(() => {
			expect(page.container.textContent).toContain(i18n.ts._serverExtensions.reloadAfterSaveFailed);
		});
		const retryButton = [...page.container.querySelectorAll<HTMLButtonElement>('button')]
			.find(x => (x.textContent ?? '').includes(i18n.ts.retry));
		assert.exists(retryButton, '再試行ボタンが存在する');
		await fireEvent.click(retryButton!);

		await vi.waitFor(() => {
			expect(page.container.textContent).not.toContain(i18n.ts._serverExtensions.reloadAfterSaveFailed);
		});
		expect(h.misskeyApiMock).toHaveBeenCalledTimes(2);

		h.apiWithDialogMock.mockClear();
		await clickSave(page);
		await vi.waitFor(() => {
			expect(h.apiWithDialogMock).toHaveBeenCalledWith('admin/update-meta', {
				providedClientExtensions: [
					expect.objectContaining({
						id: 'ext-1',
						updatedAt: '2026-01-02T00:00:00.000Z',
					}),
				],
				expectedProvidedClientExtensionsRevision: 'rev-2',
			}, undefined);
		});
	});
});
