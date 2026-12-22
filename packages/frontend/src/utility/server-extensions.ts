/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ref, watch } from 'vue';
import type * as Misskey from 'misskey-js';
import { isSafeMode } from '@@/js/config.js';
import { miLocalStorage } from '@/local-storage.js';
import { prefer } from '@/preferences.js';
import { misskeyApi } from '@/utility/misskey-api.js';

export type ServerExtension = Misskey.Endpoints['server-extensions']['res'][number];

export const serverExtensions = ref<ServerExtension[]>([]);

let serverExtensionsFetched = false;

export async function fetchServerExtensions(force = false): Promise<ServerExtension[]> {
	if (!force && serverExtensionsFetched) return serverExtensions.value;

	const response = await misskeyApi('server-extensions');
	serverExtensions.value = response;
	serverExtensionsFetched = true;
	return response;
}

type ServerExtensionCssEntry = Pick<ServerExtension, 'id' | 'source'>;

function applyServerExtensionCss(entries: ServerExtensionCssEntry[]): void {
	window.document.head.querySelectorAll<HTMLStyleElement>('style[data-server-extension-css]').forEach(style => style.remove());

	const userCustomCss = window.document.head.querySelector('style[data-user-custom-css]');
	for (const entry of entries) {
		const style = window.document.createElement('style');
		style.dataset.serverExtensionCss = 'true';
		style.dataset.serverExtensionId = entry.id;
		style.textContent = entry.source;
		window.document.head.insertBefore(style, userCustomCss);
	}
}

function removeDisabledServerExtensionCss(enabledIds: Record<string, true>): void {
	window.document.head.querySelectorAll<HTMLStyleElement>('style[data-server-extension-css]').forEach(style => {
		const id = style.dataset.serverExtensionId;
		if (id == null || enabledIds[id] !== true) style.remove();
	});

	try {
		const cached = miLocalStorage.getItem('serverExtensionCss');
		if (cached == null) return;

		let entries: ServerExtensionCssEntry[];
		try {
			const parsed: unknown = JSON.parse(cached);
			entries = Array.isArray(parsed)
				? parsed.filter((entry): entry is ServerExtensionCssEntry => entry != null && typeof entry.id === 'string' && typeof entry.source === 'string')
				: [];
		} catch {
			entries = [];
		}

		const remaining = entries.filter(entry => enabledIds[entry.id] === true);
		if (remaining.length === 0) {
			miLocalStorage.removeItem('serverExtensionCss');
		} else if (remaining.length !== entries.length) {
			miLocalStorage.setItem('serverExtensionCss', JSON.stringify(remaining));
		}
	} catch (error) {
		console.error('Failed to update cached server extension CSS:', error);
	}
}

export function syncServerExtensionCss(extensions: ServerExtension[] = serverExtensions.value): void {
	if (isSafeMode) {
		applyServerExtensionCss([]);
		return;
	}

	const enabledIds = prefer.r.serverExtensionCssOptIns.value;
	if (!serverExtensionsFetched) {
		// カタログ取得前でも、現在の opt-in に含まれない CSS とキャッシュは除去する
		removeDisabledServerExtensionCss(enabledIds);
		return;
	}

	const entries = extensions
		.filter(extension => extension.type === 'css' && enabledIds[extension.id] === true)
		.map(extension => ({
			id: extension.id,
			source: extension.source,
		}));

	try {
		if (entries.length === 0) {
			miLocalStorage.removeItem('serverExtensionCss');
		} else {
			miLocalStorage.setItem('serverExtensionCss', JSON.stringify(entries));
		}
	} catch (error) {
		// キャッシュを保存できなくても現在の画面への適用は続行する
		console.error('Failed to cache server extension CSS:', error);
	}
	applyServerExtensionCss(entries);
}

export async function refreshServerExtensions(): Promise<ServerExtension[]> {
	const extensions = await fetchServerExtensions(true);
	syncServerExtensionCss(extensions);
	return extensions;
}

export function isServerExtensionCssEnabled(extensionId: string): boolean {
	const optIns = prefer.r.serverExtensionCssOptIns.value;
	return Object.hasOwn(optIns, extensionId) && optIns[extensionId] === true;
}

export function setServerExtensionCssEnabled(extensionId: string, enabled: boolean): void {
	const current = prefer.r.serverExtensionCssOptIns.value;
	// 計算プロパティ/fromEntries を使って `__proto__` などのIDも独自プロパティとして保持する
	const next: Record<string, true> = enabled
		? { ...current, [extensionId]: true }
		: Object.fromEntries(Object.entries(current).filter(([key]) => key !== extensionId));
	prefer.commit('serverExtensionCssOptIns', next);
	syncServerExtensionCss();
}

// タブ間同期やクラウド取得で設定値が再読込された場合もCSSを再同期する
if (prefer.r.serverExtensionCssOptIns != null) {
	watch(prefer.r.serverExtensionCssOptIns, () => {
		syncServerExtensionCss();
	}, { deep: true, flush: 'sync' });
}

export function findServerExtensionPluginInstall(extensionId: string) {
	return prefer.r.plugins.value.find(plugin => plugin.serverExtension?.id === extensionId) ?? null;
}

export function hasServerExtensionPluginUpdate(extension: ServerExtension): boolean {
	const installed = findServerExtensionPluginInstall(extension.id);
	return installed != null && installed.serverExtension?.updatedAt !== extension.updatedAt;
}
