/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, test, assert } from 'vitest';
import {
	composeLegacyPreferenceProfile,
	serializeSyncSubject,
	splitLegacyPreferenceProfile,
} from '@/client-storage/preferences.js';

describe('preference workspace documents', () => {
	test('splits base and owner-scoped values into profile, overlay, and sync manifest documents', () => {
		const split = splitLegacyPreferenceProfile({
			id: 'profile-1',
			version: '1.0.0',
			type: 'main',
			modifiedAt: 100,
			name: 'main',
			preferences: {
				theme: [[{}, 'dark', { sync: true }]],
				widgets: [[{ server: 'misskey.local', account: 'user-1' }, [{ name: 'calendar' }], {}]],
				unknownFutureKey: [[{ server: 'misskey.local' }, { nested: true }, { sync: true }]],
			} as any,
		});

		assert.equal(split.profileDocument.baseValues.theme.value, 'dark');
		assert.equal(split.profileDocument.baseValues.widgets, undefined);
		assert.equal(split.overlays.length, 2);
		assert.equal(split.overlays.some(overlay => overlay.slot.account === 'user-1'), true);
		assert.equal(split.manifest.policies[serializeSyncSubject('theme', {})]?.enabled, true);
		assert.equal(split.manifest.policies[serializeSyncSubject('unknownFutureKey', { server: 'misskey.local' })]?.enabled, true);
	});

	test('round-trips unknown keys and sync metadata through composed legacy shape', () => {
		const source = {
			id: 'profile-1',
			version: '1.0.0',
			type: 'main' as const,
			modifiedAt: 100,
			name: 'main',
			preferences: {
				theme: [[{}, 'dark', { sync: true }]],
				unknownFutureKey: [[{ server: 'misskey.local' }, { nested: true }, { sync: true }]],
			} as any,
		};
		const split = splitLegacyPreferenceProfile(source);
		const composed = composeLegacyPreferenceProfile(split.profileDocument, split.overlays, split.manifest);

		assert.deepEqual(composed.preferences.theme, [[{
			server: null,
			account: null,
			device: null,
		}, 'dark', { sync: true }]]);
		assert.deepEqual(composed.preferences.unknownFutureKey, [[{
			server: 'misskey.local',
			account: null,
			device: null,
		}, { nested: true }, { sync: true }]]);
	});
});
