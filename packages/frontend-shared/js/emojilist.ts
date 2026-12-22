/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const unicodeEmojiCategories = ['face', 'people', 'animals_and_nature', 'food_and_drink', 'activity', 'travel_and_places', 'objects', 'symbols', 'flags'] as const;

export type UnicodeEmojiDef = {
	name: string;
	char: string;
	category: typeof unicodeEmojiCategories[number];
};

export type EmojilistData = typeof import('./emojilist-data.js');

let emojilistDataPromise: Promise<EmojilistData> | null = null;

/**
 * emojilist.json と派生 Map を必要になるまで初期バンドルへ入れずに読み込む。
 */
export function loadEmojilist(): Promise<EmojilistData> {
	return emojilistDataPromise ??= import('./emojilist-data.js').catch(err => {
		// 読み込みに失敗した Promise をキャッシュし続けると再試行できないため、次回呼び出しで再取得する
		emojilistDataPromise = null;
		throw err;
	});
}

export async function getUnicodeEmojiOrNull(char: string) {
	return (await loadEmojilist()).getUnicodeEmojiOrNull(char);
}

export async function getUnicodeEmoji(char: string) {
	return (await loadEmojilist()).getUnicodeEmoji(char);
}

export async function isSupportedEmoji(char: string) {
	return (await loadEmojilist()).isSupportedEmoji(char);
}

export async function getEmojiName(char: string) {
	return (await loadEmojilist()).getEmojiName(char);
}

export interface CustomEmojiFolderTree {
	value: string;
	category: string;
	children: CustomEmojiFolderTree[];
}
