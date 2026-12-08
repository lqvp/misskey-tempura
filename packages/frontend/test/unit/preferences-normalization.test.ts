/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, test, assert } from 'vitest';
import { PreferencesManager } from '@/preferences/manager.js';
import { getClientDeviceId } from '@/utility/logical-clock.js';
import { scrubPreferenceValues } from '@/client-storage/preferences.js';
import { miLocalStorage } from '@/local-storage.js';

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

	test('resolves and persists a device-scoped override without cloud sync metadata', () => {
		const prefer = createPreferences(null);
		prefer.commitDevice('postFormActions', ['poll']);

		const matched = prefer.getMatchedRecordOf('postFormActions');
		assert.deepEqual(matched[1], ['poll']);
		assert.equal(matched[0].device, getClientDeviceId());
		assert.equal(matched[2].sync ?? false, false);
	});

	test('scrubs scoped credentials without removing inherited endpoint settings', async () => {
		miLocalStorage.setItem('preferences', JSON.stringify({
			preferences: {
				openaiToken: [
					[{}, 'base-secret', {}],
					[{ server: 'example.local', account: 'user-1' }, 'user-secret', {}],
					[{ server: 'example.local', account: 'user-1', device: 'device-1' }, 'device-secret', {}],
					[{ server: 'example.local', account: 'user-2' }, 'other-secret', {}],
				],
				openaiBaseUrl: [
					[{}, 'https://llm.example/v1', {}],
					[{ server: 'example.local', account: 'user-1' }, 'https://account-llm.example/v1', {}],
				],
			},
		}));

		await scrubPreferenceValues(['openaiToken', 'openaiBaseUrl'], {
			account: { server: 'example.local', id: 'user-1' },
			fallbackSlot: {},
			fallbackKeys: ['openaiToken'],
		});

		const profile = miLocalStorage.getItemAsJson('preferences');
		assert.deepEqual(profile.preferences.openaiToken, [
			[{ server: 'example.local', account: 'user-2' }, 'other-secret', {}],
		]);
		assert.deepEqual(profile.preferences.openaiBaseUrl, [
			[{}, 'https://llm.example/v1', {}],
		]);
	});
});
