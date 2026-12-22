/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Ref } from 'vue';

const h = vi.hoisted(() => ({
	misskeyApiMock: vi.fn(),
	storage: new Map<string, string>(),
	optIns: null as Ref<Record<string, true>> | null,
}));

vi.mock('@/local-storage.js', () => ({
	miLocalStorage: {
		getItem: (key: string) => h.storage.get(key) ?? null,
		setItem: (key: string, value: string) => {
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

import { refreshServerExtensions } from '@/utility/server-extensions.js';

const cachedCss = [
	{ id: 'css-1', source: 'body { color: red; }' },
	{ id: 'css-2', source: 'body { color: blue; }' },
];

function addAppliedStyle(id: string, source: string): void {
	const style = window.document.createElement('style');
	style.dataset.serverExtensionCss = 'true';
	style.dataset.serverExtensionId = id;
	style.textContent = source;
	window.document.head.appendChild(style);
}

function appliedIds(): string[] {
	return [...window.document.head.querySelectorAll<HTMLStyleElement>('style[data-server-extension-css]')]
		.map(style => style.dataset.serverExtensionId ?? '');
}

function cachedIds(): string[] | null {
	const cached = h.storage.get('serverExtensionCss');
	if (cached == null) return null;
	return (JSON.parse(cached) as { id: string }[]).map(entry => entry.id);
}

describe('server-extensions CSS (カタログ取得前)', () => {
	beforeEach(() => {
		window.document.head.innerHTML = '';
		h.storage.clear();
		h.optIns!.value = {};
		h.misskeyApiMock.mockReset();
	});

	afterEach(() => {
		window.document.head.innerHTML = '';
	});

	test('カタログ取得前に opt-in が解除されたら該当する適用中 CSS とキャッシュだけを除去する', () => {
		addAppliedStyle('css-1', cachedCss[0].source);
		addAppliedStyle('css-2', cachedCss[1].source);
		h.storage.set('serverExtensionCss', JSON.stringify(cachedCss));

		h.optIns!.value = { 'css-1': true, 'css-2': true };
		expect(appliedIds()).toEqual(['css-1', 'css-2']);
		expect(cachedIds()).toEqual(['css-1', 'css-2']);

		h.optIns!.value = { 'css-2': true };
		expect(appliedIds()).toEqual(['css-2']);
		expect(cachedIds()).toEqual(['css-2']);

		h.optIns!.value = {};
		expect(appliedIds()).toEqual([]);
		expect(cachedIds()).toBeNull();
	});

	test('初回のカタログ取得に失敗した後の opt-in 解除でも CSS とキャッシュを除去する', async () => {
		addAppliedStyle('css-1', cachedCss[0].source);
		h.storage.set('serverExtensionCss', JSON.stringify([cachedCss[0]]));
		h.optIns!.value = { 'css-1': true };
		h.misskeyApiMock.mockRejectedValue(new Error('network'));

		await expect(refreshServerExtensions()).rejects.toThrow('network');
		expect(appliedIds()).toEqual(['css-1']);

		h.optIns!.value = {};
		expect(appliedIds()).toEqual([]);
		expect(cachedIds()).toBeNull();
	});
});
