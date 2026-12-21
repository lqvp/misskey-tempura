/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import _emojilist from '@misskey-dev/emoji-data/emojilist.json';
import { forceColorizeEmoji } from './emoji-colorize.js';
import { unicodeEmojiCategories } from './emojilist.js';
import type { UnicodeEmojiDef } from './emojilist.js';

export const emojilist: UnicodeEmojiDef[] = _emojilist.map(x => ({
	name: x[1] as string,
	char: x[0] as string,
	category: unicodeEmojiCategories[x[2] as number],
}));

const unicodeEmojisMap = new Map<string, UnicodeEmojiDef>(
	emojilist.map(x => [x.char, x]),
);

const indexByChar = new Map<string, number>();
const charGroupByCategory = new Map<string, string[]>();
for (let i = 0; i < emojilist.length; i++) {
	const emo = emojilist[i];
	indexByChar.set(emo.char, i);

	if (charGroupByCategory.has(emo.category)) {
		charGroupByCategory.get(emo.category)?.push(emo.char);
	} else {
		charGroupByCategory.set(emo.category, [emo.char]);
	}
}

export const emojiCharByCategory = charGroupByCategory;

export function getUnicodeEmojiOrNull(char: string): UnicodeEmojiDef | null {
	// Colorize it because emojilist.json assumes that
	return unicodeEmojisMap.get(forceColorizeEmoji(char))
		// カラースタイル絵文字がjsonに無い場合はテキストスタイル絵文字にフォールバックする
		?? unicodeEmojisMap.get(char)
		// それでも見つからない場合はnullを返す
		?? null;
}

export function getUnicodeEmoji(char: string): UnicodeEmojiDef | string {
	// 絵文字が見つからない場合はそのまま返す（絵文字情報がjsonに無い場合、このフォールバックが無いとレンダリングに失敗する）
	return getUnicodeEmojiOrNull(char) ?? char;
}

export function isSupportedEmoji(char: string): boolean {
	return unicodeEmojisMap.has(forceColorizeEmoji(char)) || unicodeEmojisMap.has(char);
}

export function getEmojiName(char: string): string {
	// Colorize it because emojilist.json assumes that
	const idx = indexByChar.get(forceColorizeEmoji(char)) ?? indexByChar.get(char);
	if (idx === undefined) {
		// 絵文字情報がjsonに無い場合は名前の取得が出来ないのでそのまま返すしか無い
		return char;
	} else {
		return emojilist[idx].name;
	}
}
