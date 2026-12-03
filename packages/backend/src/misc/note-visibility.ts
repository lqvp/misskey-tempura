/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { noteVisibilities } from '@/types.js';

export type NoteVisibility = typeof noteVisibilities[number];
export type CanonicalNoteVisibility = Exclude<NoteVisibility, 'public_non_ltl'>;

/**
 * `public_non_ltl` を canonical な audience (`public`) と派生フラグに分解した表現。
 * DB/API入力では `public_non_ltl` が visibility enum に入るが、pack後の公開表現では
 * `visibility: 'public'` + `dontShowOnLtl: true` になる。
 */
export type NoteVisibilitySemantics =
	| {
		canonicalVisibility: 'public';
		dontShowOnLtl: boolean;
	}
	| {
		canonicalVisibility: Exclude<CanonicalNoteVisibility, 'public'>;
		dontShowOnLtl: false;
	};

export function decomposeNoteVisibility(visibility: NoteVisibility): NoteVisibilitySemantics {
	if (visibility === 'public_non_ltl') {
		return {
			canonicalVisibility: 'public',
			dontShowOnLtl: true,
		};
	}

	if (visibility === 'public') {
		return {
			canonicalVisibility: 'public',
			dontShowOnLtl: false,
		};
	}

	return {
		canonicalVisibility: visibility,
		dontShowOnLtl: false,
	};
}

export function composeNoteVisibility(semantics: NoteVisibilitySemantics): NoteVisibility {
	return semantics.canonicalVisibility === 'public' && semantics.dontShowOnLtl
		? 'public_non_ltl'
		: semantics.canonicalVisibility;
}

export function toCanonicalNoteVisibility(visibility: NoteVisibility): CanonicalNoteVisibility {
	return decomposeNoteVisibility(visibility).canonicalVisibility;
}
