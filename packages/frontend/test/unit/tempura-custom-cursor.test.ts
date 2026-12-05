/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { nextTick } from 'vue';
import { instance } from '@/instance.js';
import { initTempuraCustomCursor } from '@tempura/frontend/features/appearance/custom-cursor.js';

describe('tempura custom cursor', () => {
	afterEach(async () => {
		vi.restoreAllMocks();
		instance.customCursorUrl = null;
		instance.customCursorPointerUrl = null;
		instance.customCursorTextUrl = null;
		instance.customCursorProgressUrl = null;
		instance.customCursorWaitUrl = null;
		await nextTick();
		window.document.head.innerHTML = '';
		window.document.body.innerHTML = '';
	});

	test('状態別カーソルstyleを生成しhoverした要素へ種別classを適用する', async () => {
		vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
			return { cursor: (element as HTMLElement).style.cursor || 'auto' } as CSSStyleDeclaration;
		});
		instance.customCursorUrl = 'https://example.com/default.png';
		instance.customCursorPointerUrl = 'https://example.com/pointer.png';
		instance.customCursorTextUrl = null;
		instance.customCursorProgressUrl = null;
		instance.customCursorWaitUrl = null;

		initTempuraCustomCursor();
		await nextTick();

		const style = window.document.getElementById('tempura-custom-cursor');
		expect(style?.textContent).toContain('cursor: url("https://example.com/default.png"), auto !important');
		expect(style?.textContent).toContain('cursor: url("https://example.com/pointer.png"), pointer !important');
		expect(style?.textContent).toContain('cursor: url("https://example.com/default.png"), text !important');

		const link = window.document.createElement('a');
		link.style.cursor = 'pointer';
		window.document.body.appendChild(link);
		link.dispatchEvent(new window.Event('pointerover', { bubbles: true }));
		expect(link.classList.contains('tempura-custom-cursor-pointer')).toBe(true);

		const input = window.document.createElement('textarea');
		input.style.cursor = 'text';
		window.document.body.appendChild(input);
		input.dispatchEvent(new window.Event('pointerover', { bubbles: true }));
		expect(input.classList.contains('tempura-custom-cursor-text')).toBe(true);
	});

	test('URL未設定ならstyleを残さず既存classを除去する', async () => {
		vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
			return { cursor: (element as HTMLElement).style.cursor || 'auto' } as CSSStyleDeclaration;
		});
		instance.customCursorUrl = 'https://example.com/default.png';
		initTempuraCustomCursor();
		await nextTick();

		const target = window.document.createElement('div');
		target.style.cursor = 'default';
		window.document.body.appendChild(target);
		target.dispatchEvent(new window.Event('pointerover', { bubbles: true }));
		expect(target.classList.contains('tempura-custom-cursor-default')).toBe(true);

		instance.customCursorUrl = null;
		await nextTick();

		expect(window.document.getElementById('tempura-custom-cursor')).toBeNull();
		expect(target.classList.contains('tempura-custom-cursor-default')).toBe(false);
	});
});
