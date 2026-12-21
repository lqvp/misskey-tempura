/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * テキストスタイル絵文字（U+260Eなどの1文字で表現される絵文字）をカラースタイル絵文字に変換します（VS16:U+FE0Fを付与）。
 */
export function colorizeEmoji(char: string) {
	// <文字列>.length はコードポイント数ではなくUTF-16コードユニット数を返すため、サロゲートペアを含む絵文字で誤動作する。
	// そのため、配列に変換してコードポイント数を数える方法を取る。
	return Array.from(char).length === 1 ? `${char}\uFE0F` : char;
}

/**
 * 文字種にかかわらず、カラースタイル絵文字への変換を試みます（emojilist の検索用・フォールバックが必須）。
 */
export function forceColorizeEmoji(char: string) {
	// <文字列>.length はコードポイント数ではなくUTF-16コードユニット数を返すため、サロゲートペアを含む絵文字で誤動作する。
	// そのため、配列に変換してコードポイント数を数える方法を取る。
	const chars = Array.from(char);
	if (chars.includes('\uFE0F')) {
		return char;
	} else {
		chars.splice(1, 0, '\uFE0F');
		return chars.join('');
	}
}
