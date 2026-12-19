/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * URLのリソースを取得し、data URIに変換する
 */
export async function fetchAsDataUri(url: string, signal?: AbortSignal): Promise<string> {
	const res = await window.fetch(url, { signal });
	if (!res.ok) throw new Error(`Failed to fetch ${url}: ${res.status}`);
	const blob = await res.blob();

	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result as string);
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(blob);
	});
}
