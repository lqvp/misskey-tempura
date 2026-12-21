/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Plugin } from 'rolldown';

const nonAsciiRegex = /[^\x00-\x7F]/;
const nonAsciiRegexGlobal = /[^\x00-\x7F]/gu;

/**
 * 文字列中の非 ASCII 文字を JavaScript の Unicode エスケープに置換する。
 *
 * BMP の文字は `\uXXXX`、非 BMP の文字は `\u{XXXXX}` にする。
 * どちらも文字列リテラル・テンプレートリテラル・コメント・正規表現・識別子の
 * いずれの文脈でも有効なエスケープなので、そのまま置換できる。
 */
export function escapeNonAscii(code: string): string {
	return code.replace(nonAsciiRegexGlobal, (char) => {
		const codePoint = char.codePointAt(0);
		if (codePoint == null) return char;
		if (codePoint <= 0xFFFF) {
			return `\\u${codePoint.toString(16).padStart(4, '0')}`;
		}
		return `\\u{${codePoint.toString(16)}}`;
	});
}

/**
 * 出力チャンクに残った非 ASCII 文字を Unicode エスケープに置換するプラグイン。
 *
 * rolldown の `charset: 'ascii'` はコード部分を ASCII 化するが、ライセンスコメントなどに
 * 含まれる非 ASCII 文字はそのまま残る。V8 は非 ASCII 文字を含むソース文字列を
 * two-byte 表現で保持するため、コメントも含めて ASCII 化してヒープ使用量を削減する。
 */
export function asciiChunkPlugin(): Plugin {
	return {
		name: 'ascii-chunk',
		renderChunk(code) {
			if (!nonAsciiRegex.test(code)) return null;
			return escapeNonAscii(code);
		},
	};
}
