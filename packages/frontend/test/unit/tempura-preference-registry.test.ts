/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { PREF_DEF } from '@/preferences/def.js';
import { genSearchIndexes } from '@/utility/inapp-search.js';
import {
	getTempuraPreferenceSearchMarkerId,
	matchesTempuraPreferenceConditions,
	tempuraEarthquakePreferenceFields,
	tempuraEarthquakePreferenceSearchIndexItems,
	tempuraTimelinePreferenceFields,
	tempuraTimelinePreferenceSearchIndexItems,
} from '@tempura/frontend/pages/settings/tempura-settings/preference-registry.js';
import type {
	AnyTempuraPreferenceField,
	TempuraPreferenceKey,
	TempuraPreferenceValue,
} from '@tempura/frontend/pages/settings/tempura-settings/preference-registry.js';

function flattenFields(fields: readonly AnyTempuraPreferenceField[]): AnyTempuraPreferenceField[] {
	return fields.flatMap((field) => [field, ...flattenFields(field.children ?? [])]);
}

function expectedControlForDefault(value: unknown): 'switch' | 'number' | 'select' | null {
	if (value === null) return null;
	if (typeof value === 'boolean') return 'switch';
	if (typeof value === 'number') return 'number';
	return 'select';
}

describe('tempura preference registry', () => {
	test('preference key と control が重複なく PREF_DEF の値型に対応する', () => {
		const fields = flattenFields([
			...tempuraTimelinePreferenceFields,
			...tempuraEarthquakePreferenceFields,
		]);
		expect(new Set(fields.map((field) => field.key)).size).toBe(fields.length);

		for (const field of fields) {
			const expectedControl = expectedControlForDefault(PREF_DEF[field.key].default);
			if (expectedControl != null) expect(field.control).toBe(expectedControl);
			if (field.control === 'select') {
				expect(field.items.map((item) => item.value)).toContain(PREF_DEF[field.key].default);
			}
		}
	});

	test('検索項目は timeline 7件・earthquake 17件で ID が一意', () => {
		expect(tempuraTimelinePreferenceSearchIndexItems).toHaveLength(7);
		expect(tempuraEarthquakePreferenceSearchIndexItems).toHaveLength(17);

		const ids = [
			...tempuraTimelinePreferenceSearchIndexItems,
			...tempuraEarthquakePreferenceSearchIndexItems,
		].map((item) => item.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	test('表示・無効化条件を評価できる', () => {
		const values = {
			enableTsunamiWarning: false,
			earthquakeWarningReportFilterMode: 'any',
		} as const;
		const getValue = <K extends TempuraPreferenceKey>(key: K): TempuraPreferenceValue<K> => {
			return values[key as keyof typeof values] as TempuraPreferenceValue<K>;
		};

		expect(matchesTempuraPreferenceConditions({
			key: 'enableTsunamiWarning',
			equals: false,
		}, getValue)).toBe(true);
		expect(matchesTempuraPreferenceConditions({
			key: 'earthquakeWarningReportFilterMode',
			oneOf: ['nth', 'both'],
		}, getValue)).toBe(false);
		expect(matchesTempuraPreferenceConditions({
			key: 'earthquakeWarningReportFilterMode',
			notOneOf: ['nth', 'both'],
		}, getValue)).toBe(true);
		expect(matchesTempuraPreferenceConditions([
			{
				key: 'enableTsunamiWarning',
				equals: false,
			},
			{
				key: 'earthquakeWarningReportFilterMode',
				notOneOf: ['nth', 'both'],
			},
		], getValue)).toBe(true);
	});

	test('search-index:settings の静的 SearchMarker が registry のラベル・親・キーワードと一致する', async () => {
		const { searchIndexes: rawIndexes } = await import('search-index:settings');
		const indexed = genSearchIndexes(structuredClone(rawIndexes));
		const expectedItems = [
			...tempuraTimelinePreferenceSearchIndexItems,
			...tempuraEarthquakePreferenceSearchIndexItems,
		];
		const expectedIds = new Set(expectedItems.map((item) => item.id));
		const materialized = indexed.filter((item) => expectedIds.has(item.id));

		expect(materialized).toHaveLength(expectedItems.length);

		for (const expected of expectedItems) {
			const item = indexed.find((candidate) => candidate.id === expected.id);
			expect(item, expected.id).toBeDefined();
			expect(item!.parentId).toBe(expected.parentId);
			expect(item!.label).toBe(expected.label());
			expect(item!.keywords).toEqual(expected.keywords);
		}
	});

	test('registry の検索項目は親セクション直後に既存順で並ぶ', async () => {
		const { searchIndexes: rawIndexes } = await import('search-index:settings');
		const parents = new Map<string, string[]>();

		for (const field of [
			...tempuraTimelinePreferenceFields,
			...tempuraEarthquakePreferenceFields,
		]) {
			if (field.search === false) continue;
			const ids = parents.get(field.search.parentId) ?? [];
			ids.push(getTempuraPreferenceSearchMarkerId(field));
			parents.set(field.search.parentId, ids);
		}

		for (const [parentId, childIds] of parents) {
			const parentIndex = rawIndexes.findIndex((item) => item.id === parentId);
			expect(parentIndex, parentId).toBeGreaterThanOrEqual(0);
			expect(rawIndexes.slice(parentIndex + 1, parentIndex + 1 + childIds.length).map((item) => item.id)).toEqual(childIds);
		}
	});
});
