/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { resolveNoteVisibilityForCreate } from '@/core/note-visibility-policy.js';
import type { NoteVisibilityPolicyInput, NoteVisibilityRolePolicies } from '@/core/note-visibility-policy.js';
import type { NoteVisibility } from '@/misc/note-visibility.js';

const visibilities = [
	'public',
	'public_non_ltl',
	'home',
	'followers',
	'specified',
] as const satisfies readonly NoteVisibility[];

const allowAllPolicies: NoteVisibilityRolePolicies = {
	canPublicNote: true,
	canPublicNonLtlNote: true,
	canHomeNote: true,
};

type ResolveOverrides = Partial<Omit<NoteVisibilityPolicyInput, 'policies'>> & {
	policies?: Partial<NoteVisibilityRolePolicies>;
};

function resolveVisibility(overrides: ResolveOverrides = {}): NoteVisibility {
	const { policies: policyOverrides, ...inputOverrides } = overrides;
	return resolveNoteVisibilityForCreate({
		visibility: 'public',
		hasChannel: false,
		containsSensitiveWords: false,
		isSilencedRemoteUser: false,
		replyVisibility: null,
		renoteVisibility: null,
		...inputOverrides,
		policies: {
			...allowAllPolicies,
			...policyOverrides,
		},
	});
}

describe('resolveNoteVisibilityForCreate', () => {
	describe('制約なし', () => {
		test.each(visibilities)('%s はそのまま返る', (visibility) => {
			expect(resolveVisibility({ visibility })).toBe(visibility);
		});
	});

	describe('sensitiveWords', () => {
		test.each([
			'public',
			'public_non_ltl',
			'home',
		] as const satisfies readonly NoteVisibility[])('%s は canHomeNote 有効時に home へ降格する', (visibility) => {
			expect(resolveVisibility({
				visibility,
				containsSensitiveWords: true,
			})).toBe('home');
		});

		test.each([
			'public',
			'public_non_ltl',
			'home',
		] as const satisfies readonly NoteVisibility[])('%s は canHomeNote 無効時に followers まで降格する', (visibility) => {
			expect(resolveVisibility({
				visibility,
				containsSensitiveWords: true,
				policies: { canHomeNote: false },
			})).toBe('followers');
		});

		test.each([
			'followers',
			'specified',
		] as const satisfies readonly NoteVisibility[])('%s は sensitiveWords で変更されない', (visibility) => {
			expect(resolveVisibility({
				visibility,
				containsSensitiveWords: true,
			})).toBe(visibility);
		});

		test('channel 内では sensitiveWords による降格を行わない', () => {
			expect(resolveVisibility({
				visibility: 'public',
				hasChannel: true,
				containsSensitiveWords: true,
			})).toBe('public');
		});
	});

	describe('role policies', () => {
		test('public は canPublicNote 無効かつ canHomeNote 有効時に home へ降格する', () => {
			expect(resolveVisibility({
				visibility: 'public',
				policies: { canPublicNote: false },
			})).toBe('home');
		});

		test('public は canPublicNote 無効かつ canHomeNote 無効時に followers まで降格する', () => {
			expect(resolveVisibility({
				visibility: 'public',
				policies: { canPublicNote: false, canHomeNote: false },
			})).toBe('followers');
		});

		test('public_non_ltl は canPublicNote 無効でも降格する (公開投稿の禁止はセミパブリックにも効く)', () => {
			expect(resolveVisibility({
				visibility: 'public_non_ltl',
				policies: { canPublicNote: false },
			})).toBe('home');
		});

		test('public_non_ltl は canPublicNote 無効かつ canHomeNote 無効時に followers まで降格する', () => {
			expect(resolveVisibility({
				visibility: 'public_non_ltl',
				policies: { canPublicNote: false, canHomeNote: false },
			})).toBe('followers');
		});

		test('public_non_ltl は canPublicNonLtlNote 無効かつ canHomeNote 有効時に home へ降格する', () => {
			expect(resolveVisibility({
				visibility: 'public_non_ltl',
				policies: { canPublicNonLtlNote: false },
			})).toBe('home');
		});

		test('public_non_ltl は canPublicNonLtlNote 無効かつ canHomeNote 無効時に followers まで降格する', () => {
			expect(resolveVisibility({
				visibility: 'public_non_ltl',
				policies: { canPublicNonLtlNote: false, canHomeNote: false },
			})).toBe('followers');
		});

		test('home は canHomeNote 無効時に followers へ降格する', () => {
			expect(resolveVisibility({
				visibility: 'home',
				policies: { canHomeNote: false },
			})).toBe('followers');
		});

		test.each([
			'followers',
			'specified',
		] as const satisfies readonly NoteVisibility[])('%s は public/home 系ポリシーで変更されない', (visibility) => {
			expect(resolveVisibility({
				visibility,
				policies: {
					canPublicNote: false,
					canPublicNonLtlNote: false,
					canHomeNote: false,
				},
			})).toBe(visibility);
		});

		test('channel 内では role policies による降格を行わない', () => {
			expect(resolveVisibility({
				visibility: 'public',
				hasChannel: true,
				policies: { canPublicNote: false, canHomeNote: false },
			})).toBe('public');
		});
	});

	describe('silenced instance', () => {
		test('public は home へ降格する', () => {
			expect(resolveVisibility({
				visibility: 'public',
				isSilencedRemoteUser: true,
			})).toBe('home');
		});

		test('home への降格後に canHomeNote 無効なら followers まで降格する', () => {
			expect(resolveVisibility({
				visibility: 'public',
				isSilencedRemoteUser: true,
				policies: { canHomeNote: false },
			})).toBe('followers');
		});

		test('public_non_ltl は現行挙動では降格しない', () => {
			expect(resolveVisibility({
				visibility: 'public_non_ltl',
				isSilencedRemoteUser: true,
			})).toBe('public_non_ltl');
		});
	});

	describe('renote による降格マトリクス', () => {
		test.each([
			'public',
			'public_non_ltl',
		] as const)('renote元が %s のときは変更しない', (renoteVisibility) => {
			for (const visibility of visibilities) {
				expect(resolveVisibility({ visibility, renoteVisibility })).toBe(visibility);
			}
		});

		test.each([
			['public', 'home'],
			['public_non_ltl', 'home'],
			['home', 'home'],
			['followers', 'followers'],
			['specified', 'specified'],
		] as const satisfies readonly [NoteVisibility, NoteVisibility][])('renote元が home のとき %s は %s になる', (visibility, expected) => {
			expect(resolveVisibility({ visibility, renoteVisibility: 'home' })).toBe(expected);
		});

		test.each([
			['public', 'followers'],
			['public_non_ltl', 'public_non_ltl'],
			['home', 'followers'],
			['followers', 'followers'],
			['specified', 'specified'],
		] as const satisfies readonly [NoteVisibility, NoteVisibility][])('renote元が followers のとき %s は %s になる', (visibility, expected) => {
			expect(resolveVisibility({ visibility, renoteVisibility: 'followers' })).toBe(expected);
		});
	});

	describe('reply による降格マトリクス', () => {
		test.each([
			'public',
			'public_non_ltl',
		] as const)('reply元が %s のときは変更しない', (replyVisibility) => {
			for (const visibility of visibilities) {
				expect(resolveVisibility({ visibility, replyVisibility })).toBe(visibility);
			}
		});

		test.each([
			['public', 'home'],
			['public_non_ltl', 'home'],
			['home', 'home'],
			['followers', 'followers'],
			['specified', 'specified'],
		] as const satisfies readonly [NoteVisibility, NoteVisibility][])('reply元が home のとき %s は %s になる', (visibility, expected) => {
			expect(resolveVisibility({ visibility, replyVisibility: 'home' })).toBe(expected);
		});

		test.each([
			['public', 'followers'],
			['public_non_ltl', 'followers'],
			['home', 'followers'],
			['followers', 'followers'],
			['specified', 'specified'],
		] as const satisfies readonly [NoteVisibility, NoteVisibility][])('reply元が followers のとき %s は %s になる', (visibility, expected) => {
			expect(resolveVisibility({ visibility, replyVisibility: 'followers' })).toBe(expected);
		});

		test.each([
			['public', 'specified'],
			['public_non_ltl', 'specified'],
			['home', 'specified'],
			['followers', 'specified'],
			['specified', 'specified'],
		] as const satisfies readonly [NoteVisibility, NoteVisibility][])('reply元が specified のとき %s は %s になる', (visibility, expected) => {
			expect(resolveVisibility({ visibility, replyVisibility: 'specified' })).toBe(expected);
		});
	});

	describe('適用順', () => {
		test('renote の後に reply の制約を適用する', () => {
			expect(resolveVisibility({
				visibility: 'public',
				renoteVisibility: 'home',
				replyVisibility: 'followers',
			})).toBe('followers');
		});

		test('renote/reply による home 化の後にも canHomeNote を再適用する', () => {
			expect(resolveVisibility({
				visibility: 'public',
				renoteVisibility: 'home',
				policies: { canHomeNote: false },
			})).toBe('followers');
		});
	});
});
