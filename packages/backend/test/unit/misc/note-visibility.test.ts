/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { composeNoteVisibility, decomposeNoteVisibility, toCanonicalNoteVisibility } from '@tempura/backend/misc/note-visibility.js';
import type { CanonicalNoteVisibility, NoteVisibility } from '@tempura/backend/misc/note-visibility.js';

describe('note visibility semantics', () => {
	test.each([
		['public', 'public', false],
		['public_non_ltl', 'public', true],
		['home', 'home', false],
		['followers', 'followers', false],
		['specified', 'specified', false],
	] as const satisfies readonly [NoteVisibility, CanonicalNoteVisibility, boolean][])('%s を canonical visibility と dontShowOnLtl に分解できる', (visibility, canonicalVisibility, dontShowOnLtl) => {
		expect(decomposeNoteVisibility(visibility)).toEqual({
			canonicalVisibility,
			dontShowOnLtl,
		});
		expect(toCanonicalNoteVisibility(visibility)).toBe(canonicalVisibility);
	});

	test.each([
		'public',
		'public_non_ltl',
		'home',
		'followers',
		'specified',
	] as const satisfies readonly NoteVisibility[])('%s は分解後に元の stored visibility へ戻る', (visibility) => {
		expect(composeNoteVisibility(decomposeNoteVisibility(visibility))).toBe(visibility);
	});
});
