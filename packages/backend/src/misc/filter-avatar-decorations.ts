/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isImportedAvatarDecoration } from '@/core/AvatarDecorationService.js';
import type { MiAvatarDecoration } from '@/models/AvatarDecoration.js';

export type AvatarDecorationOrigin = 'local' | 'remote' | 'combined';

export const avatarDecorationSorts = [
	'default',
	'+name',
	'-name',
	'+createdAt',
	'-createdAt',
	'+updatedAt',
	'-updatedAt',
	'+host',
	'-host',
] as const;
export type AvatarDecorationSort = typeof avatarDecorationSorts[number];

type FilterableDecoration = Pick<MiAvatarDecoration, 'id' | 'name' | 'description' | 'category' | 'host' | 'isRemote' | 'updatedAt'>;

function compareIds(a: string, b: string): number {
	if (a === b) return 0;
	return a < b ? -1 : 1;
}

function compareNames(a: FilterableDecoration, b: FilterableDecoration): number {
	return a.name.localeCompare(b.name) || compareIds(a.id, b.id);
}

function compareNullableStrings(a: string | null | undefined, b: string | null | undefined, direction: 1 | -1): number {
	const aMissing = a == null || a === '';
	const bMissing = b == null || b === '';
	if (aMissing || bMissing) {
		if (aMissing && bMissing) return 0;
		// 値がないものは昇順・降順どちらでも末尾に寄せる
		return aMissing ? 1 : -1;
	}
	return direction * a.toLowerCase().localeCompare(b.toLowerCase());
}

function compareNullableDates(a: Date | null | undefined, b: Date | null | undefined, direction: 1 | -1): number {
	const aTime = a?.getTime();
	const bTime = b?.getTime();
	if (aTime == null || bTime == null) {
		if (aTime == null && bTime == null) return 0;
		// 未更新など値がないものは昇順・降順どちらでも末尾に寄せる
		return aTime == null ? 1 : -1;
	}
	return direction * (aTime - bTime);
}

function compareDecorations<T extends FilterableDecoration>(a: T, b: T, sort: AvatarDecorationSort): number {
	switch (sort) {
		case '+name':
			return a.name.localeCompare(b.name) || compareIds(a.id, b.id);
		case '-name':
			return -a.name.localeCompare(b.name) || compareIds(a.id, b.id);
		case '+createdAt':
			return compareIds(a.id, b.id);
		case '-createdAt':
			return -compareIds(a.id, b.id);
		case '+updatedAt':
			return compareNullableDates(a.updatedAt, b.updatedAt, 1) || compareNames(a, b);
		case '-updatedAt':
			return compareNullableDates(a.updatedAt, b.updatedAt, -1) || compareNames(a, b);
		case '+host':
			return compareNullableStrings(a.host, b.host, 1) || compareNames(a, b);
		case '-host':
			return compareNullableStrings(a.host, b.host, -1) || compareNames(a, b);
		case 'default': {
			const aIsRemote = isImportedAvatarDecoration(a);
			const bIsRemote = isImportedAvatarDecoration(b);
			if (aIsRemote !== bIsRemote) return aIsRemote ? 1 : -1;
			return compareNames(a, b);
		}
	}
}

/**
 * デコレーションを絞り込み、指定された順に並べた新しい配列を返す。
 * query は名前・説明・カテゴリ・リモートhostに対する大文字小文字を区別しない部分一致。空文字なら絞り込まない。
 * sort を省略した場合はローカル優先・名前順。createdAt は時刻順のIDを作成時刻の代理として使う。
 */
export function filterAvatarDecorations<T extends FilterableDecoration>(
	decorations: readonly T[],
	opts: { query: string; origin: AvatarDecorationOrigin; sort?: AvatarDecorationSort },
): T[] {
	const query = opts.query.toLowerCase();

	const filtered = decorations.filter(decoration => {
		const isRemote = isImportedAvatarDecoration(decoration);
		if (opts.origin === 'local' && isRemote) return false;
		if (opts.origin === 'remote' && !isRemote) return false;
		if (query === '') return true;

		return decoration.name.toLowerCase().includes(query) ||
			decoration.description.toLowerCase().includes(query) ||
			(decoration.category?.toLowerCase().includes(query) ?? false) ||
			(decoration.host?.toLowerCase().includes(query) ?? false);
	});

	return filtered.sort((a, b) => compareDecorations(a, b, opts.sort ?? 'default'));
}
