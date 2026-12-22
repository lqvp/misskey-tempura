/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Ref } from 'vue';

const h = vi.hoisted(() => ({
	misskeyApiMock: vi.fn(),
	storage: new Map<string, string>(),
	failSetItem: false,
	optIns: null as Ref<Record<string, true>> | null,
}));

vi.mock('@/local-storage.js', () => ({
	miLocalStorage: {
		getItem: (key: string) => h.storage.get(key) ?? null,
		setItem: (key: string, value: string) => {
			if (h.failSetItem) throw new Error('QuotaExceededError');
			h.storage.set(key, value);
		},
		removeItem: (key: string) => {
			h.storage.delete(key);
		},
	},
}));

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: h.misskeyApiMock,
}));

vi.mock('@/preferences.js', async () => {
	const { ref } = await import('vue');
	h.optIns = ref<Record<string, true>>({});
	return {
		prefer: {
			r: {
				get serverExtensionCssOptIns() {
					return h.optIns;
				},
			},
			commit: (key: string, value: unknown) => {
				if (key === 'serverExtensionCssOptIns' && h.optIns != null) {
					h.optIns.value = value as Record<string, true>;
				}
			},
		},
	};
});

import {
	fetchServerExtensions,
	isServerExtensionCssEnabled,
	refreshServerExtensions,
	setServerExtensionCssEnabled,
} from '@/utility/server-extensions.js';

const extensions = [
	{
		id: 'css-1',
		type: 'css',
		name: 'CSS 1',
		description: null,
		author: null,
		version: '1.0.0',
		source: 'body { color: red; }',
		featured: false,
		published: true,
		updatedAt: '2026-01-01T00:00:00.000Z',
	},
	{
		id: '__proto__',
		type: 'css',
		name: 'CSS proto',
		description: null,
		author: null,
		version: '1.0.0',
		source: 'body { color: blue; }',
		featured: false,
		published: true,
		updatedAt: '2026-01-01T00:00:00.000Z',
	},
] as const;

function appliedIds(): string[] {
	return [...window.document.head.querySelectorAll<HTMLStyleElement>('style[data-server-extension-css]')]
		.map(style => style.dataset.serverExtensionId ?? '');
}

describe('server-extensions CSS', () => {
	beforeEach(async () => {
		window.document.head.innerHTML = '';
		h.storage.clear();
		h.failSetItem = false;
		h.optIns!.value = {};
		h.misskeyApiMock.mockReset();
		h.misskeyApiMock.mockResolvedValue([...extensions]);
		await refreshServerExtensions();
	});

	afterEach(() => {
		window.document.head.innerHTML = '';
	});

	test('opt-in した CSS だけを適用し、無効化で取り除く', async () => {
		setServerExtensionCssEnabled('css-1', true);
		expect(appliedIds()).toEqual(['css-1']);
		expect(isServerExtensionCssEnabled('css-1')).toBe(true);

		setServerExtensionCssEnabled('css-1', false);
		expect(appliedIds()).toEqual([]);
		expect(isServerExtensionCssEnabled('css-1')).toBe(false);
	});

	test('キャッシュ保存に失敗しても現在の画面へ CSS を適用する', () => {
		h.failSetItem = true;
		setServerExtensionCssEnabled('css-1', true);
		expect(appliedIds()).toEqual(['css-1']);
	});

	test('__proto__ という ID も独自プロパティとして保存し適用できる', () => {
		setServerExtensionCssEnabled('__proto__', true);
		expect(Object.hasOwn(h.optIns!.value, '__proto__')).toBe(true);
		expect(isServerExtensionCssEnabled('__proto__')).toBe(true);
		expect(appliedIds()).toEqual(['__proto__']);

		setServerExtensionCssEnabled('__proto__', false);
		expect(Object.hasOwn(h.optIns!.value, '__proto__')).toBe(false);
		expect(isServerExtensionCssEnabled('__proto__')).toBe(false);
		expect(appliedIds()).toEqual([]);
	});

	test('別タブやクラウド同期で opt-in が再読込されたら CSS を再同期する', () => {
		setServerExtensionCssEnabled('css-1', true);
		expect(appliedIds()).toEqual(['css-1']);

		h.optIns!.value = {};
		expect(appliedIds()).toEqual([]);
	});

	test('カタログが空になったら適用中の CSS を取り除く', async () => {
		h.misskeyApiMock.mockResolvedValue([]);
		await refreshServerExtensions();
		expect(appliedIds()).toEqual([]);
		expect(await fetchServerExtensions()).toEqual([]);
	});
});
