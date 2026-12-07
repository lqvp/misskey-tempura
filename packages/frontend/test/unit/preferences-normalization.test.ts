/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, test, assert } from 'vitest';
import { PreferencesManager } from '@/preferences/manager.js';

function createPreferences(profile: unknown, account: { id: string } | null = null): PreferencesManager {
	return new PreferencesManager({
		load: () => profile as any,
		save: () => {},
		cloudGetBulk: async () => ({}),
		cloudGet: async () => null,
		cloudSet: async () => {},
	}, account);
}

describe('preferences normalization', () => {
	test('adds a fallback record when an imported profile only has account overrides', () => {
		const prefer = createPreferences({
			id: 'profile-1',
			version: '1.0.0',
			type: 'main',
			modifiedAt: 1,
			name: 'main',
			preferences: {
				openaiToken: [[{ server: 'example.local', account: 'user-1' }, 'secret', {}]],
			},
		}, { id: 'user-2' });

		const matched = prefer.getMatchedRecordOf('openaiToken');
		assert.equal(matched[0].account ?? null, null);
		assert.equal(matched[1], null);
		assert.equal(prefer.profile.preferences.openaiToken.length, 2);
	});
});
