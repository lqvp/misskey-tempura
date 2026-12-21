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

function applyServerExtensionCss(css: string): void {
	const existing = window.document.head.querySelector<HTMLStyleElement>('style[data-server-extension-css]');
	if (css.length === 0) {
		existing?.remove();
		return;
	}

	const style = existing ?? window.document.createElement('style');
	style.dataset.serverExtensionCss = 'true';
	style.textContent = css;

	if (existing == null) {
		const userCustomCss = window.document.head.querySelector('style[data-user-custom-css]');
		window.document.head.insertBefore(style, userCustomCss);
	}
}

export function syncServerExtensionCss(extensions: ServerExtension[] = serverExtensions.value): void {
	if (isSafeMode) {
		applyServerExtensionCss('');
		return;
	}

	const enabledIds = prefer.r.serverExtensionCssOptIns.value;
	const css = extensions
		.filter(extension => extension.type === 'css' && enabledIds[extension.id] === true)
		.map(extension => `/* ${extension.name} v${extension.version} */\n${extension.source}`)
		.join('\n\n');

	if (css.length === 0) {
		miLocalStorage.removeItem('serverExtensionCss');
	} else {
		miLocalStorage.setItem('serverExtensionCss', css);
	}
	applyServerExtensionCss(css);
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
