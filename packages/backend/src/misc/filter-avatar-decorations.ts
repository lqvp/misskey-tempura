/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isImportedAvatarDecoration } from '@/core/AvatarDecorationService.js';
import { aidRegExp, parseAid } from '@/misc/id/aid.js';
import { aidxRegExp, parseAidx } from '@/misc/id/aidx.js';
import { meidRegExp, parseMeid } from '@/misc/id/meid.js';
import { meidgRegExp, parseMeidg } from '@/misc/id/meidg.js';
import { objectIdRegExp, parseObjectId } from '@/misc/id/object-id.js';
import { parseUlid, ulidRegExp } from '@/misc/id/ulid.js';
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

function compareNullableTimes(aTime: number | null, bTime: number | null, direction: 1 | -1): number {
	if (aTime == null || bTime == null) {
		if (aTime == null && bTime == null) return 0;
		// 値がないものは昇順・降順どちらでも末尾に寄せる
		return aTime == null ? 1 : -1;
	}
	return direction * (aTime - bTime);
}

function compareNullableDates(a: Date | null | undefined, b: Date | null | undefined, direction: 1 | -1): number {
	return compareNullableTimes(a?.getTime() ?? null, b?.getTime() ?? null, direction);
}

const MIN_PLAUSIBLE_ID_TIME = 946684800000; // 2000-01-01。aid系のepochでもある
const ID_CLOCK_SKEW_TOLERANCE_MS = 1000 * 60 * 60 * 24;

function isPlausibleIdTime(time: number): boolean {
	return Number.isFinite(time) && time >= MIN_PLAUSIBLE_ID_TIME && time <= Date.now() + ID_CLOCK_SKEW_TOLERANCE_MS;
}

function parseMeidOrObjectIdTime(id: string): number | null {
	const meidTime = parseMeid(id).date.getTime();
	const objectIdTime = parseObjectId(id).date.getTime();
	const meidPlausible = isPlausibleIdTime(meidTime);
	const objectIdPlausible = isPlausibleIdTime(objectIdTime);

	// meid と objectid は文字種・長さが同じだが、meid を objectid として読むと約68年未来、
	// objectid を meid として読むと大きく過去になるため、現実的な時刻になる方を採用する
	if (meidPlausible === objectIdPlausible) return null;
	return meidPlausible ? meidTime : objectIdTime;
}

function parseTimeOrderedId(id: string): number | null {
	if (aidRegExp.test(id)) return parseAid(id).date.getTime();
	if (aidxRegExp.test(id)) return parseAidx(id).date.getTime();
	if (meidgRegExp.test(id)) return parseMeidg(id).date.getTime();
	if (ulidRegExp.test(id)) return parseUlid(id).date.getTime();
	if (objectIdRegExp.test(id) && meidRegExp.test(id)) return parseMeidOrObjectIdTime(id);
	return null;
}

function compareDecorations<T extends FilterableDecoration>(a: T, b: T, sort: AvatarDecorationSort): number {
	switch (sort) {
		case '+name':
			return a.name.localeCompare(b.name) || compareIds(a.id, b.id);
		case '-name':
			return -a.name.localeCompare(b.name) || compareIds(a.id, b.id);
		case '+createdAt':
			return compareNullableTimes(parseTimeOrderedId(a.id), parseTimeOrderedId(b.id), 1) || compareIds(a.id, b.id);
		case '-createdAt':
			return compareNullableTimes(parseTimeOrderedId(a.id), parseTimeOrderedId(b.id), -1) || compareIds(a.id, b.id);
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
 * sort を省略した場合はローカル優先・名前順。createdAt は時刻順のIDを作成時刻の代理として使い、判別できないIDは末尾に寄せる。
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
