/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Packed } from '@/misc/json-schema.js';
import { isQuotePacked, isRenotePacked } from '@/misc/is-renote.js';

export type PackedNoteTriStateFilter = 'all' | 'exclude' | 'only';
export type PackedNoteVisibilityFilter = 'all' | 'public' | 'public_non_ltl' | 'home' | 'followers' | 'specified';

export type PackedNotePredicateOptions = {
	includeKeywords: string[];
	excludeKeywords: string[];
	renoteFilter: PackedNoteTriStateFilter;
	fileFilter: PackedNoteTriStateFilter;
	cwFilter: PackedNoteTriStateFilter;
	pollFilter: PackedNoteTriStateFilter;
	quoteFilter: PackedNoteTriStateFilter;
	visibilityFilter: PackedNoteVisibilityFilter;
};

export function hasContentSensitivePackedNoteFilters(options: PackedNotePredicateOptions): boolean {
	return options.includeKeywords.length > 0 ||
		options.excludeKeywords.length > 0 ||
		options.renoteFilter !== 'all' ||
		options.fileFilter !== 'all' ||
		options.cwFilter !== 'all' ||
		options.pollFilter !== 'all' ||
		options.quoteFilter !== 'all';
}

export function needsPackedNotePostFiltering(options: PackedNotePredicateOptions): boolean {
	return hasContentSensitivePackedNoteFilters(options) || options.visibilityFilter !== 'all';
}

export function matchesTriStateFilter(value: PackedNoteTriStateFilter, target: boolean): boolean {
	return !(value === 'exclude' && target) && !(value === 'only' && !target);
}

export function packedNoteHasFiles(note: Packed<'Note'>): boolean {
	return note.fileIds != null && note.fileIds.length > 0;
}

export function isPurePackedRenote(note: Packed<'Note'>): boolean {
	return isRenotePacked(note) && !isQuotePacked(note);
}

export function matchesPackedNoteVisibility(note: Packed<'Note'>, visibilityFilter: PackedNoteVisibilityFilter): boolean {
	if (visibilityFilter === 'all') return true;
	if (visibilityFilter === 'public_non_ltl') return note.dontShowOnLtl === true;
	if (visibilityFilter === 'public') return note.visibility === 'public' && note.dontShowOnLtl !== true;
	return note.visibility === visibilityFilter;
}

function keywordText(note: Packed<'Note'>): string {
	const renote = note.renote != null && typeof note.renote === 'object' ? note.renote : null;
	return [note.text, note.cw, renote?.text, renote?.cw].filter((x): x is string => typeof x === 'string').join('\n').toLowerCase();
}

/**
 * pack後の見え方を使ってカスタムTLの内容条件を判定する述語を作る。
 * 非表示化・公開範囲降格の影響を受ける条件をSQLだけで確定させず、
 * 実際にクライアントへ返す表現と同じ状態で最終判定するために使う。
 */
export function createPackedNotePredicate(options: PackedNotePredicateOptions): (note: Packed<'Note'>) => boolean {
	const contentSensitiveFiltering = hasContentSensitivePackedNoteFilters(options);

	return (note) => {
		// 中身が隠れたノートを条件ごとに残す/落とすと、隠れたCW・ファイル・引用形式を結果から推測できる。
		if (note.isHidden && contentSensitiveFiltering) return false;
		const text = keywordText(note);
		if (options.includeKeywords.length > 0 && !options.includeKeywords.some(x => text.includes(x.toLowerCase()))) return false;
		if (options.excludeKeywords.some(x => text.includes(x.toLowerCase()))) return false;
		const pureRenote = isPurePackedRenote(note);
		if (!matchesTriStateFilter(options.renoteFilter, pureRenote)) return false;
		if (!matchesTriStateFilter(options.fileFilter, packedNoteHasFiles(note))) return false;
		if (!matchesTriStateFilter(options.cwFilter, note.cw != null)) return false;
		if (!matchesTriStateFilter(options.pollFilter, note.poll != null)) return false;
		if (!matchesTriStateFilter(options.quoteFilter, note.renoteId != null && !pureRenote)) return false;
		return matchesPackedNoteVisibility(note, options.visibilityFilter);
	};
}
