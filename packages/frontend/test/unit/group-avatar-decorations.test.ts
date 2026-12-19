/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { getAvatarDecorationsRemoteStatus, groupAvatarDecorations } from '@/utility/group-avatar-decorations.js';

describe('groupAvatarDecorations', () => {
	test('groups special category names without using inherited object properties', () => {
		const decorations = [
			{ id: '1', category: 'constructor' },
			{ id: '2', category: '__proto__' },
			{ id: '3', category: 'constructor' },
			{ id: '4', category: null },
		];

		const grouped = groupAvatarDecorations(decorations);

		expect(grouped['constructor'].map(decoration => decoration.id)).toEqual(['1', '3']);
		expect(grouped['__proto__'].map(decoration => decoration.id)).toEqual(['2']);
		expect(grouped[''].map(decoration => decoration.id)).toEqual(['4']);
	});

	test('groups empty and whitespace-only categories as uncategorized', () => {
		const grouped = groupAvatarDecorations([
			{ id: '1', category: null },
			{ id: '2', category: '' },
			{ id: '3', category: '  \t' },
			{ id: '4', category: 'cats' },
		]);

		expect(grouped[''].map(decoration => decoration.id)).toEqual(['1', '2', '3']);
		expect(grouped.cats.map(decoration => decoration.id)).toEqual(['4']);
	});
});

describe('getAvatarDecorationsRemoteStatus', () => {
	test('returns the shared host only when every decoration is remote and has one host', () => {
		expect(getAvatarDecorationsRemoteStatus([
			{ isRemote: true, host: 'remote.example' },
			{ isRemote: true, host: 'remote.example' },
		])).toEqual({ isRemoteOnly: true, remoteHost: 'remote.example' });
	});

	test('does not return a host for mixed origins or mixed remote hosts', () => {
		expect(getAvatarDecorationsRemoteStatus([
			{ isRemote: true, host: 'remote.example' },
			{ isRemote: false, host: null },
		])).toEqual({ isRemoteOnly: false, remoteHost: null });
		expect(getAvatarDecorationsRemoteStatus([
			{ isRemote: true, host: 'a.example' },
			{ isRemote: true, host: 'b.example' },
		])).toEqual({ isRemoteOnly: true, remoteHost: null });
	});

	test('falls back to no host when remote decorations do not have host metadata', () => {
		expect(getAvatarDecorationsRemoteStatus([
			{ isRemote: true, host: null },
		])).toEqual({ isRemoteOnly: true, remoteHost: null });
	});
});
