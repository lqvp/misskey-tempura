/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, it } from 'vitest';
import {
	createPackedNotePredicate,
	isPurePackedRenote,
	matchesTriStateFilter,
} from '@tempura/backend/misc/packed-note-filter.js';
import type { PackedNotePredicateOptions } from '@tempura/backend/misc/packed-note-filter.js';
import type { Packed } from '@/misc/json-schema.js';

function packedNote(overrides: Record<string, unknown> = {}): Packed<'Note'> {
	return {
		id: 'note-id',
		text: 'hello world',
		cw: null,
		renoteId: null,
		replyId: null,
		fileIds: [],
		poll: null,
		visibility: 'public',
		dontShowOnLtl: false,
		isHidden: false,
		...overrides,
	} as unknown as Packed<'Note'>;
}

function predicate(overrides: Partial<PackedNotePredicateOptions> = {}) {
	return createPackedNotePredicate({
		includeKeywords: [],
		excludeKeywords: [],
		renoteFilter: 'all',
		fileFilter: 'all',
		cwFilter: 'all',
		pollFilter: 'all',
		quoteFilter: 'all',
		visibilityFilter: 'all',
		...overrides,
	});
}

describe('matchesTriStateFilter', () => {
	it('all/exclude/onlyを判定する', () => {
		expect(matchesTriStateFilter('all', true)).toBe(true);
		expect(matchesTriStateFilter('all', false)).toBe(true);
		expect(matchesTriStateFilter('exclude', true)).toBe(false);
		expect(matchesTriStateFilter('exclude', false)).toBe(true);
		expect(matchesTriStateFilter('only', true)).toBe(true);
		expect(matchesTriStateFilter('only', false)).toBe(false);
	});
});

describe('createPackedNotePredicate', () => {
	it('pack後の本文とリノート先本文でキーワードを判定する', () => {
		expect(predicate({ includeKeywords: ['hello'] })(packedNote({ text: 'say Hello' }))).toBe(true);
		expect(predicate({ includeKeywords: ['missing'] })(packedNote())).toBe(false);
		expect(predicate({ excludeKeywords: ['hello'] })(packedNote())).toBe(false);

		const renote = packedNote({
			text: null,
			renoteId: 'target-id',
			renote: { text: 'needle in target', cw: null },
		});
		expect(predicate({ includeKeywords: ['needle'] })(renote)).toBe(true);
	});

	it('内容条件があるときは非表示ノートを落とす', () => {
		const hidden = packedNote({ isHidden: true, cw: 'secret' });
		expect(predicate({ cwFilter: 'only' })(hidden)).toBe(false);
		expect(predicate({ includeKeywords: ['secret'] })(hidden)).toBe(false);
		expect(predicate()(hidden)).toBe(true);
	});

	it('pure renoteとquoteをpack後の形状で区別する', () => {
		const pureRenote = packedNote({ renoteId: 'target-id', text: null });
		const quote = packedNote({ renoteId: 'target-id', text: 'quote text' });

		expect(isPurePackedRenote(pureRenote)).toBe(true);
		expect(isPurePackedRenote(quote)).toBe(false);
		expect(predicate({ renoteFilter: 'only' })(pureRenote)).toBe(true);
		expect(predicate({ renoteFilter: 'only' })(quote)).toBe(false);
		expect(predicate({ quoteFilter: 'only' })(pureRenote)).toBe(false);
		expect(predicate({ quoteFilter: 'only' })(quote)).toBe(true);
	});

	it('file/cw/poll条件をtri-stateで判定する', () => {
		const file = packedNote({ fileIds: ['file-id'] });
		const cw = packedNote({ cw: 'cw text' });
		const poll = packedNote({ poll: { choices: [] } });

		expect(predicate({ fileFilter: 'only' })(file)).toBe(true);
		expect(predicate({ fileFilter: 'exclude' })(file)).toBe(false);
		expect(predicate({ cwFilter: 'only' })(cw)).toBe(true);
		expect(predicate({ cwFilter: 'exclude' })(cw)).toBe(false);
		expect(predicate({ pollFilter: 'only' })(poll)).toBe(true);
		expect(predicate({ pollFilter: 'exclude' })(poll)).toBe(false);
	});

	it('公開範囲はpack後の値とLTL非表示フラグで判定する', () => {
		const publicNote = packedNote({ visibility: 'public', dontShowOnLtl: false });
		const publicNonLtl = packedNote({ visibility: 'public', dontShowOnLtl: true });
		const home = packedNote({ visibility: 'home' });

		expect(predicate({ visibilityFilter: 'public' })(publicNote)).toBe(true);
		expect(predicate({ visibilityFilter: 'public' })(publicNonLtl)).toBe(false);
		expect(predicate({ visibilityFilter: 'public_non_ltl' })(publicNonLtl)).toBe(true);
		expect(predicate({ visibilityFilter: 'home' })(home)).toBe(true);
		expect(predicate({ visibilityFilter: 'home' })(publicNote)).toBe(false);
	});
});
