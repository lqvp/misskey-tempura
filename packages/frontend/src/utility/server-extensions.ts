/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ref } from 'vue';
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

export function syncServerExtensionCss(extensions: ServerExtension[] = serverExtensions.value): void {
	if (isSafeMode) {
		applyServerExtensionCss([]);
		return;
	}

	const enabledIds = prefer.r.serverExtensionCssOptIns.value;
	const entries = extensions
		.filter(extension => extension.type === 'css' && enabledIds[extension.id] === true)
		.map(extension => ({
			id: extension.id,
			source: extension.source,
		}));

	if (entries.length === 0) {
		miLocalStorage.removeItem('serverExtensionCss');
	} else {
		miLocalStorage.setItem('serverExtensionCss', JSON.stringify(entries));
	}
	applyServerExtensionCss(entries);
}

export async function refreshServerExtensions(): Promise<ServerExtension[]> {
	const extensions = await fetchServerExtensions(true);
	syncServerExtensionCss(extensions);
	return extensions;
}

export function isServerExtensionCssEnabled(extensionId: string): boolean {
	return prefer.r.serverExtensionCssOptIns.value[extensionId] === true;
}

export function setServerExtensionCssEnabled(extensionId: string, enabled: boolean): void {
	const next = { ...prefer.r.serverExtensionCssOptIns.value };
	if (enabled) {
		next[extensionId] = true;
	} else {
		delete next[extensionId];
	}
	prefer.commit('serverExtensionCssOptIns', next);
	syncServerExtensionCss();
}

export function findServerExtensionPluginInstall(extensionId: string) {
	return prefer.r.plugins.value.find(plugin => plugin.serverExtension?.id === extensionId) ?? null;
}

export function hasServerExtensionPluginUpdate(extension: ServerExtension): boolean {
	const installed = findServerExtensionPluginInstall(extension.id);
	return installed != null && installed.serverExtension?.updatedAt !== extension.updatedAt;
}
