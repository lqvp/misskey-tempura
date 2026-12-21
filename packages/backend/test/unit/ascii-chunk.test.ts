/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, it } from 'vitest';
import { escapeNonAscii } from '../../lib/ascii-chunk.js';

describe('escapeNonAscii', () => {
	it('ASCII のみのコードはそのまま返す', () => {
		const code = 'const a = 1; // ascii';
		expect(escapeNonAscii(code)).toBe(code);
	});

	it('BMP の非 ASCII 文字を \\uXXXX に置換する', () => {
		expect(escapeNonAscii('// Jimmy Wärting')).toBe('// Jimmy W\\u00e4rting');
		expect(escapeNonAscii('"©"')).toBe('"\\u00a9"');
	});

	it('非 BMP の文字を \\u{XXXXX} に置換する', () => {
		expect(escapeNonAscii('"🚀"')).toBe('"\\u{1f680}"');
	});

	it('置換結果は ASCII のみになり、評価すると元の文字列と一致する', () => {
		const original = '"café 🚀 日本語"';
		const escaped = escapeNonAscii(original);
		expect(escaped).not.toBe(original);
		expect(escaped).toMatch(/^[\x00-\x7F]*$/);
		expect(Function(`return ${escaped};`)()).toBe('café 🚀 日本語');
	});

	it('識別子に含まれる非 ASCII 文字を置換してもコードとして有効', () => {
		const escaped = escapeNonAscii('const café = 1; return café;');
		expect(escaped).toBe('const caf\\u00e9 = 1; return caf\\u00e9;');
		expect(Function(escaped)()).toBe(1);
	});
});
