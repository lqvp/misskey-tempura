/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { watch } from 'vue';
import { instance } from '@/instance.js';

type CursorKind = 'default' | 'pointer' | 'text' | 'progress' | 'wait';

const cursorKinds: CursorKind[] = ['default', 'pointer', 'text', 'progress', 'wait'];
const classPrefix = 'tempura-custom-cursor-';
const originalCursorDataKey = 'tempuraCursorOriginal';

function escapeCursorUrl(url: string): string {
	return url.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function cursorValue(url: string | null | undefined, fallback: string): string {
	if (url == null || url.trim() === '') return fallback;
	return `url("${escapeCursorUrl(url)}"), ${fallback}`;
}

function firstCursorUrl(...urls: (string | null | undefined)[]): string | null {
	return urls.find(url => url != null && url.trim() !== '') ?? null;
}

function clearAppliedCursors(): void {
	for (const kind of cursorKinds) {
		for (const element of window.document.querySelectorAll(`.${classPrefix}${kind}`)) {
			element.classList.remove(`${classPrefix}${kind}`);
		}
	}
}

function cursorKindOf(cursor: string): CursorKind | null {
	if (cursor === 'pointer') return 'pointer';
	if (cursor === 'text') return 'text';
	if (cursor === 'progress') return 'progress';
	if (cursor === 'wait') return 'wait';
	if (cursor === 'auto' || cursor === 'default') return 'default';
	return null;
}

function removeCursorClasses(element: Element): void {
	for (const kind of cursorKinds) {
		element.classList.remove(`${classPrefix}${kind}`);
	}
}

function findOriginalCursor(element: Element): string | null {
	let current: Element | null = element;
	while (current != null) {
		const original = (current as HTMLElement).dataset?.[originalCursorDataKey];
		if (original != null) return original;
		current = current.parentElement;
	}
	return null;
}

export function initTempuraCustomCursor(): void {
	let enabled = false;

	const onPointerOver = (event: PointerEvent) => {
		if (!enabled || !(event.target instanceof window.Element)) return;

		const target = event.target;
		const htmlTarget = target as HTMLElement;
		const computedCursor = window.getComputedStyle(target).cursor;
		let originalCursor: string | null;

		if (computedCursor.startsWith('url(')) {
			originalCursor = htmlTarget.dataset?.[originalCursorDataKey] ?? findOriginalCursor(target);
		} else {
			originalCursor = computedCursor;
			if (htmlTarget.dataset != null) {
				htmlTarget.dataset[originalCursorDataKey] = computedCursor;
			}
		}

		removeCursorClasses(target);
		const kind = originalCursor != null ? cursorKindOf(originalCursor) : null;
		if (kind != null) {
			target.classList.add(`${classPrefix}${kind}`);
		}
	};

	watch(() => [
		instance.customCursorUrl,
		instance.customCursorPointerUrl,
		instance.customCursorTextUrl,
		instance.customCursorProgressUrl,
		instance.customCursorWaitUrl,
	], ([defaultUrl, pointerUrl, textUrl, progressUrl, waitUrl]) => {
		let style = window.document.getElementById('tempura-custom-cursor');
		enabled = [defaultUrl, pointerUrl, textUrl, progressUrl, waitUrl].some(url => url != null && url.trim() !== '');

		clearAppliedCursors();

		if (!enabled) {
			style?.remove();
			window.removeEventListener('pointerover', onPointerOver, true);
			return;
		}

		if (style == null) {
			style = window.document.createElement('style');
			style.id = 'tempura-custom-cursor';
			window.document.head.appendChild(style);
		}

		const pointerFallbackUrl = firstCursorUrl(pointerUrl, defaultUrl);
		const textFallbackUrl = firstCursorUrl(textUrl, defaultUrl);
		const progressFallbackUrl = firstCursorUrl(progressUrl, waitUrl, defaultUrl);
		const waitFallbackUrl = firstCursorUrl(waitUrl, progressUrl, defaultUrl);

		style.textContent = `
			html, body { cursor: ${cursorValue(defaultUrl, 'auto')} !important; }
			.${classPrefix}default { cursor: ${cursorValue(defaultUrl, 'auto')} !important; }
			.${classPrefix}pointer { cursor: ${cursorValue(pointerFallbackUrl, 'pointer')} !important; }
			.${classPrefix}text { cursor: ${cursorValue(textFallbackUrl, 'text')} !important; }
			.${classPrefix}progress { cursor: ${cursorValue(progressFallbackUrl, 'progress')} !important; }
			.${classPrefix}wait { cursor: ${cursorValue(waitFallbackUrl, 'wait')} !important; }
		`;

		window.removeEventListener('pointerover', onPointerOver, true);
		window.addEventListener('pointerover', onPointerOver, true);
	}, { immediate: true });
}
