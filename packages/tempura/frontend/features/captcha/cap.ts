/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare global {
	interface Window {
		CAP_CUSTOM_WASM_URL?: string;
		CAP_CUSTOM_HASHWX_URL?: string;
	}
}

export type CapWidgetElement = HTMLElement & {
	reset?: () => void;
};

export function resolveCapUrl(instanceUrl: string | null | undefined, path: string): string | null {
	if (!instanceUrl) return null;
	try {
		const trimmedInstanceUrl = instanceUrl.trim();
		const baseUrl = trimmedInstanceUrl.endsWith('/') ? trimmedInstanceUrl : `${trimmedInstanceUrl}/`;
		return new URL(path, baseUrl).toString();
	} catch {
		return null;
	}
}

export function setCapAssetUrls(instanceUrl: string | null | undefined): void {
	const wasmUrl = resolveCapUrl(instanceUrl, 'assets/cap_wasm_bg.wasm');
	const hashwxUrl = resolveCapUrl(instanceUrl, 'assets/hashwx.wasm');
	if (wasmUrl) window.CAP_CUSTOM_WASM_URL = wasmUrl;
	if (hashwxUrl) window.CAP_CUSTOM_HASHWX_URL = hashwxUrl;
}

export function isCapWidgetLoaded(): boolean {
	return window.customElements.get('cap-widget') != null;
}

export function getCapWidgetScriptUrl(instanceUrl: string | null | undefined): string | null {
	return resolveCapUrl(instanceUrl, 'assets/widget.js');
}

export function renderCapWidget(container: Element, options: {
	sitekey: string;
	instanceUrl: string;
	onToken: (token?: string) => void;
}): CapWidgetElement | null {
	if (!isCapWidgetLoaded()) return null;
	const apiEndpoint = resolveCapUrl(options.instanceUrl, `${encodeURIComponent(options.sitekey)}/`);
	if (!apiEndpoint) return null;

	const elem = window.document.createElement('cap-widget') as CapWidgetElement;
	elem.setAttribute('data-cap-api-endpoint', apiEndpoint);
	elem.addEventListener('solve', (event) => {
		options.onToken((event as CustomEvent<{ token?: string }>).detail?.token);
	});
	elem.addEventListener('error', () => options.onToken(undefined));
	elem.addEventListener('reset', () => options.onToken(undefined));
	container.appendChild(elem);
	return elem;
}
