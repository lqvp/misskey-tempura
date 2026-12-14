/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { groupAvatarDecorations } from '@/utility/group-avatar-decorations.js';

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
});
