/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import {
	noteSearchDatetimeLocalToTimestamp,
	noteSearchTimestampToDatetimeLocal,
	parseNoteSearchQuery,
	serializeNoteSearchApiParams,
	serializeNoteSearchUrl,
} from '@tempura/frontend/pages/search.note.filters.js';
import type { NoteSearchFilterState } from '@tempura/frontend/pages/search.note.filters.js';

const baseState: NoteSearchFilterState = {
	query: '',
	scope: 'all',
	hostInput: '',
	user: null,
	visibility: 'all',
	hasFiles: 'all',
	hasCw: 'all',
	hasReply: 'all',
	hasPoll: 'all',
	searchOperator: 'and',
	excludeWords: '',
	rangeStartAt: null,
	rangeEndAt: null,
	advancedSyntax: false,
};

const context = {
	federation: 'all',
	localHost: 'misskey.local',
};

describe('parseNoteSearchQuery', () => {
	test('restores the current advanced search URL parameters', () => {
		const parsed = parseNoteSearchQuery({
			query: 'hello world',
			userId: 'abc123',
			username: 'alice',
			host: 'local',
			visibility: 'public',
			hasFiles: 'with',
			hasCw: 'without',
			hasReply: 'with',
			hasPoll: 'without',
			searchOperator: 'or',
			excludeWords: 'spam, ads',
			rangeStartAt: '1704067200000',
			rangeEndAt: '1704153600000',
			advancedSyntax: 'true',
		}, {
			noteSearchableScope: 'global',
		});

		expect(parsed.requestedUser).toEqual({
			userId: 'abc123',
			username: 'alice',
		});
		expect(parsed.filters).toEqual({
			query: 'hello world',
			scope: 'local',
			hostInput: '',
			visibility: 'public',
			hasFiles: 'with',
			hasCw: 'without',
			hasReply: 'with',
			hasPoll: 'without',
			searchOperator: 'or',
			excludeWords: 'spam, ads',
			rangeStartAt: 1704067200000,
			rangeEndAt: 1704153600000,
			advancedSyntax: true,
		});
	});

	test('uses the current defaults and host scope rules', () => {
		expect(parseNoteSearchQuery({}, {
			noteSearchableScope: 'global',
		}).filters).toEqual({
			query: '',
			scope: 'all',
			hostInput: '',
			visibility: 'all',
			hasFiles: 'all',
			hasCw: 'all',
			hasReply: 'all',
			hasPoll: 'all',
			searchOperator: 'and',
			excludeWords: '',
			rangeStartAt: null,
			rangeEndAt: null,
			advancedSyntax: false,
		});

		expect(parseNoteSearchQuery({ host: 'example.com' }, {
			noteSearchableScope: 'global',
		}).filters.scope).toBe('server');
		expect(parseNoteSearchQuery({ host: 'example.com' }, {
			noteSearchableScope: 'global',
		}).filters.hostInput).toBe('example.com');
		expect(parseNoteSearchQuery({ host: 'example.com' }, {
			noteSearchableScope: 'local',
		}).filters.scope).toBe('local');
	});

	test('preserves unknown legacy enum values like the current URL restore', () => {
		const parsed = parseNoteSearchQuery({
			visibility: 'unexpected-visibility',
			searchOperator: 'unexpected-operator',
		}, {
			noteSearchableScope: 'global',
		});

		expect(parsed.filters.visibility).toBe('unexpected-visibility');
		expect(parsed.filters.searchOperator).toBe('unexpected-operator');
	});

	test('keeps legacy hex timestamp parsing compatible', () => {
		const parsed = parseNoteSearchQuery({
			rangeStartAt: '0x10',
			rangeEndAt: '0x20',
		}, {
			noteSearchableScope: 'global',
		});

		expect(parsed.filters.rangeStartAt).toBe(16);
		expect(parsed.filters.rangeEndAt).toBe(32);
	});

	test('keeps datetime-local input conversion minute-precision compatible', () => {
		const input = '2024-01-01T09:00';
		const timestamp = noteSearchDatetimeLocalToTimestamp(input);
		if (timestamp == null) throw new Error('datetime-local conversion failed');
		expect(noteSearchTimestampToDatetimeLocal(timestamp)).toBe(input);
		expect(noteSearchTimestampToDatetimeLocal(1704067200000)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
	});
});

describe('serializeNoteSearchUrl', () => {
	test('serializes the current clipboard URL string byte-for-byte', () => {
		const state: NoteSearchFilterState = {
			...baseState,
			query: 'hello world',
			user: {
				id: 'abc123',
				username: 'alice',
				host: 'example.com',
			},
			scope: 'user',
			visibility: 'public',
			hasFiles: 'with',
			hasCw: 'without',
			hasReply: 'with',
			hasPoll: 'without',
			searchOperator: 'or',
			advancedSyntax: true,
			excludeWords: 'spam, ads\nfoo',
			rangeStartAt: 1704067200000,
			rangeEndAt: 1704153600000,
		};

		expect(serializeNoteSearchUrl(state, 'https://misskey.local/search')).toBe(
			'https://misskey.local/search?q=hello+world&userId=abc123&username=alice&userHost=example.com&visibility=public&hasFiles=with&hasCw=without&hasReply=with&hasPoll=without&searchOperator=or&advancedSyntax=true&excludeWords=spam%2C+ads%0Afoo&rangeStartAt=1704067200000&rangeEndAt=1704153600000',
		);
	});

	test('keeps default filters omitted while still copying searchOperator', () => {
		expect(serializeNoteSearchUrl({
			...baseState,
			query: 'hello',
		}, 'https://misskey.local/search')).toBe(
			'https://misskey.local/search?q=hello&searchOperator=and',
		);
	});

	test('serializes local and server scopes like the current clipboard URL', () => {
		expect(serializeNoteSearchUrl({
			...baseState,
			scope: 'local',
		}, 'https://misskey.local/search')).toBe(
			'https://misskey.local/search?host=local&searchOperator=and',
		);

		expect(serializeNoteSearchUrl({
			...baseState,
			scope: 'server',
			hostInput: 'example.com',
		}, 'https://misskey.local/search')).toBe(
			'https://misskey.local/search?host=example.com&searchOperator=and',
		);
	});
});

describe('serializeNoteSearchApiParams', () => {
	test('serializes default filters with the current request shape', () => {
		expect(serializeNoteSearchApiParams(baseState, context)).toEqual({
			visibility: 'all',
			hasFiles: 'all',
			hasCw: 'all',
			hasReply: 'all',
			hasPoll: 'all',
			searchOperator: 'and',
		});
	});

	test('serializes advanced filters and normalizes a server URL host for the API', () => {
		expect(serializeNoteSearchApiParams({
			...baseState,
			query: '  hello world  ',
			scope: 'server',
			hostInput: ' https://example.com/user?x=1 ',
			visibility: 'public',
			hasFiles: 'with',
			hasCw: 'without',
			hasReply: 'with',
			hasPoll: 'without',
			searchOperator: 'or',
			advancedSyntax: true,
			excludeWords: 'spam, ads\nfoo  bar',
			rangeStartAt: 1704067200000,
			rangeEndAt: 1704153600000,
		}, context)).toEqual({
			visibility: 'public',
			hasFiles: 'with',
			hasCw: 'without',
			hasReply: 'with',
			hasPoll: 'without',
			searchOperator: 'or',
			advancedSyntax: true,
			query: 'hello world',
			excludeWords: ['spam', 'ads', 'foo', 'bar'],
			rangeStartAt: 1704067200000,
			rangeEndAt: 1704153600000,
			host: 'example.com',
		});
	});

	test('serializes user and local targets with the current host representation', () => {
		expect(serializeNoteSearchApiParams({
			...baseState,
			scope: 'user',
			user: {
				id: 'abc123',
				username: 'alice',
				host: null,
			},
		}, context)).toEqual({
			visibility: 'all',
			hasFiles: 'all',
			hasCw: 'all',
			hasReply: 'all',
			hasPoll: 'all',
			searchOperator: 'and',
			host: '.',
			userId: 'abc123',
		});

		expect(serializeNoteSearchApiParams({
			...baseState,
			scope: 'local',
		}, context)).toEqual({
			visibility: 'all',
			hasFiles: 'all',
			hasCw: 'all',
			hasReply: 'all',
			hasPoll: 'all',
			searchOperator: 'and',
			host: '.',
		});
	});
});
