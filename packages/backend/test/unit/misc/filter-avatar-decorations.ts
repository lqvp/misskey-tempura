/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { filterAvatarDecorations } from '@/misc/filter-avatar-decorations.js';
import { genAid } from '@/misc/id/aid.js';
import { genAidx } from '@/misc/id/aidx.js';
import { genMeid } from '@/misc/id/meid.js';
import { genObjectId } from '@/misc/id/object-id.js';

const deco = (name: string, description = '', category: string | null = null, isRemote = false, host: string | null = null, id = name, updatedAt: Date | null = null) => ({ id, name, description, category, isRemote, host, updatedAt });

const decorations = [
	deco('import_remote.example_x1', 'Imported from remote.example', null, true),
	deco('Star', 'shiny', 'Seasonal'),
	deco('cat_ears', 'nyan'),
	deco('import_other.example_y2', 'Imported from other.example', 'Seasonal', true),
	deco('100%_hat'),
];

const names = (xs: { name: string }[]) => xs.map(x => x.name);

describe('filterAvatarDecorations', () => {
	test('returns everything with local first, sorted by name, when query is empty', () => {
		expect(names(filterAvatarDecorations(decorations, { query: '', origin: 'combined' }))).toEqual([
			'100%_hat', 'cat_ears', 'Star', 'import_other.example_y2', 'import_remote.example_x1',
		]);
	});

	test('filters by origin', () => {
		expect(names(filterAvatarDecorations(decorations, { query: '', origin: 'local' }))).toEqual(['100%_hat', 'cat_ears', 'Star']);
		expect(names(filterAvatarDecorations(decorations, { query: '', origin: 'remote' }))).toEqual(['import_other.example_y2', 'import_remote.example_x1']);
	});

	test('matches name, description and category case-insensitively', () => {
		expect(names(filterAvatarDecorations(decorations, { query: 'STAR', origin: 'combined' }))).toEqual(['Star']);
		expect(names(filterAvatarDecorations(decorations, { query: 'nyan', origin: 'combined' }))).toEqual(['cat_ears']);
		expect(names(filterAvatarDecorations(decorations, { query: 'seasonal', origin: 'combined' }))).toEqual(['Star', 'import_other.example_y2']);
	});

	test('matches remote host case-insensitively', () => {
		const input = [
			deco('remote decoration', '', null, true, 'MiSskey.EXAMPLE'),
			deco('local decoration'),
		];
		expect(names(filterAvatarDecorations(input, { query: 'misskey.example', origin: 'combined' }))).toEqual(['remote decoration']);
		expect(names(filterAvatarDecorations(input, { query: 'SSKEY.EXA', origin: 'remote' }))).toEqual(['remote decoration']);
	});

	test('treats _ and % literally', () => {
		expect(names(filterAvatarDecorations(decorations, { query: '%_', origin: 'combined' }))).toEqual(['100%_hat']);
		expect(names(filterAvatarDecorations(decorations, { query: 't_e', origin: 'combined' }))).toEqual(['cat_ears']);
	});

	test('uses isRemote rather than import_ prefix or host availability for origin', () => {
		const input = [
			deco('original remote name', 'remote', null, true),
			deco('import_custom', 'renamed before host migration', null, true),
		];
		expect(names(filterAvatarDecorations(input, { query: '', origin: 'remote' }))).toEqual(['import_custom', 'original remote name']);
		expect(filterAvatarDecorations(input, { query: '', origin: 'local' })).toEqual([]);
	});

	test('sorts by name in both directions without local-first grouping', () => {
		const input = [
			deco('beta', '', null, true, null, '3'),
			deco('alpha', '', null, false, null, '2'),
			deco('gamma', '', null, false, null, '1'),
		];
		expect(names(filterAvatarDecorations(input, { query: '', origin: 'combined', sort: '+name' }))).toEqual(['alpha', 'beta', 'gamma']);
		expect(names(filterAvatarDecorations(input, { query: '', origin: 'combined', sort: '-name' }))).toEqual(['gamma', 'beta', 'alpha']);
	});

	test('sorts mixed time-ordered id formats by created-at in both directions', () => {
		const oldest = Date.parse('2024-01-01T00:00:00Z');
		const middle = Date.parse('2024-02-01T00:00:00Z');
		const newer = Date.parse('2024-03-01T00:00:00Z');
		const newest = Date.parse('2024-04-01T00:00:00Z');
		const input = [
			deco('meid newest', '', null, false, null, genMeid(newest)),
			deco('aid middle', '', null, false, null, genAid(middle)),
			deco('objectid oldest', '', null, false, null, genObjectId(oldest)),
			deco('aidx newer', '', null, false, null, genAidx(newer)),
		];
		expect(names(filterAvatarDecorations(input, { query: '', origin: 'combined', sort: '+createdAt' }))).toEqual(['objectid oldest', 'aid middle', 'aidx newer', 'meid newest']);
		expect(names(filterAvatarDecorations(input, { query: '', origin: 'combined', sort: '-createdAt' }))).toEqual(['meid newest', 'aidx newer', 'aid middle', 'objectid oldest']);
	});

	test('keeps ids with unknown time formats last in created-at order', () => {
		const input = [
			deco('unknown', '', null, false, null, 'custom-id'),
			deco('known', '', null, false, null, genAid(Date.parse('2024-01-01T00:00:00Z'))),
		];
		expect(names(filterAvatarDecorations(input, { query: '', origin: 'combined', sort: '+createdAt' }))).toEqual(['known', 'unknown']);
		expect(names(filterAvatarDecorations(input, { query: '', origin: 'combined', sort: '-createdAt' }))).toEqual(['known', 'unknown']);
	});

	test('sorts by updatedAt and keeps missing values last in both directions', () => {
		const input = [
			deco('never', '', null, false, null, '3', null),
			deco('newer', '', null, false, null, '1', new Date('2024-02-01T00:00:00Z')),
			deco('older', '', null, false, null, '2', new Date('2024-01-01T00:00:00Z')),
		];
		expect(names(filterAvatarDecorations(input, { query: '', origin: 'combined', sort: '+updatedAt' }))).toEqual(['older', 'newer', 'never']);
		expect(names(filterAvatarDecorations(input, { query: '', origin: 'combined', sort: '-updatedAt' }))).toEqual(['newer', 'older', 'never']);
	});

	test('sorts by host and keeps missing hosts last in both directions', () => {
		const input = [
			deco('local', '', null, false, null, '3'),
			deco('z host', '', null, true, 'z.example', '1'),
			deco('a host', '', null, true, 'a.example', '2'),
		];
		expect(names(filterAvatarDecorations(input, { query: '', origin: 'combined', sort: '+host' }))).toEqual(['a host', 'z host', 'local']);
		expect(names(filterAvatarDecorations(input, { query: '', origin: 'combined', sort: '-host' }))).toEqual(['z host', 'a host', 'local']);
	});

	test('does not mutate the input array', () => {
		const input = [...decorations];
		filterAvatarDecorations(input, { query: '', origin: 'combined' });
		expect(input).toEqual(decorations);
	});
});
