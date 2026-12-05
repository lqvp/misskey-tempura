/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { normalizeSignupPassphrase, isSignupPassphraseMatch, resolveStaticSignupCode } from '@tempura/backend/misc/normalize-signup-passphrase.js';

describe('normalizeSignupPassphrase', () => {
	test('collapses whitespace and trims', () => {
		expect(normalizeSignupPassphrase('  hello   world  ')).toBe('hello world');
	});

	test('is case-insensitive', () => {
		expect(normalizeSignupPassphrase('HeLLo')).toBe('hello');
	});

	test('normalizes full-width characters via NFKC', () => {
		expect(normalizeSignupPassphrase('Ｔｅｓｔ　Ｐｈｒａｓｅ')).toBe('test phrase');
	});

	test('normalizes full-width alphanumerics mixed with half-width', () => {
		expect(normalizeSignupPassphrase('ｍｉｓｓｋｅｙ １２３')).toBe('misskey 123');
	});
});

describe('isSignupPassphraseMatch', () => {
	test('matches with formatting differences', () => {
		expect(isSignupPassphraseMatch('  規約を よんだ  ', '規約を　よんだ')).toBe(true);
	});

	test('rejects different passphrases', () => {
		expect(isSignupPassphraseMatch('wrong', 'correct')).toBe(false);
	});

	test('rejects empty input', () => {
		expect(isSignupPassphraseMatch('', 'correct')).toBe(false);
		expect(isSignupPassphraseMatch('   ', 'correct')).toBe(false);
	});

	test('rejects when expected is null or empty', () => {
		expect(isSignupPassphraseMatch('correct', null)).toBe(false);
		expect(isSignupPassphraseMatch('correct', undefined)).toBe(false);
		expect(isSignupPassphraseMatch('correct', '')).toBe(false);
	});

	test('rejects when input is null or undefined', () => {
		expect(isSignupPassphraseMatch(null, 'correct')).toBe(false);
		expect(isSignupPassphraseMatch(undefined, 'correct')).toBe(false);
	});

	test('rejects non-string runtime values', () => {
		// /signup は生ルートのため文字列以外が渡ってくる可能性がある
		expect(isSignupPassphraseMatch({} as unknown as string, 'correct')).toBe(false);
		expect(isSignupPassphraseMatch('correct', [] as unknown as string)).toBe(false);
	});
});

describe('resolveStaticSignupCode', () => {
	test('固定招待コードは厳密一致で判定する', () => {
		expect(resolveStaticSignupCode('fixed-secret', 'fixed-secret', null)).toBe('fixedInviteCode');
		expect(resolveStaticSignupCode(' fixed-secret ', 'fixed-secret', null)).toBeNull();
	});

	test('合言葉は正規化付きで判定する', () => {
		expect(resolveStaticSignupCode(' himitsu   kotoba ', null, 'Himitsu Kotoba')).toBe('signupPassphrase');
	});

	test('両方に一致する場合は固定招待コードを優先する', () => {
		expect(resolveStaticSignupCode('same-secret', 'same-secret', 'same-secret')).toBe('fixedInviteCode');
	});

	test('不一致と文字列以外を拒否する', () => {
		expect(resolveStaticSignupCode('wrong', 'fixed-secret', 'Himitsu Kotoba')).toBeNull();
		expect(resolveStaticSignupCode({}, 'fixed-secret', 'Himitsu Kotoba')).toBeNull();
	});
});
