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
import { mergeProfileDocuments } from '@/preferences/profile-sync.js';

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

	test('keeps tombstones for array items removed from a previous document', () => {
		const baseProfile = {
			id: 'profile-1',
			version: '1.0.0',
			type: 'main' as const,
			modifiedAt: 100,
			name: 'main',
			preferences: {
				mutingEmojis: [[{}, ['emoji-a', 'emoji-b'], {}]],
			} as any,
		};
		const previous = splitLegacyPreferenceProfile(baseProfile);
		const next = splitLegacyPreferenceProfile({
			...baseProfile,
			modifiedAt: 200,
			preferences: {
				mutingEmojis: [[{}, ['emoji-a'], {}]],
			} as any,
		}, previous);

		assert.deepEqual(next.profileDocument.baseValues.mutingEmojis.itemTombstones, [{
			value: 'emoji-b',
			updatedAt: 200,
		}]);
	});

	test('records an item addition clock when a tombstoned array item is added again', () => {
		const baseProfile = {
			id: 'profile-1',
			version: '1.0.0',
			type: 'main' as const,
			modifiedAt: 100,
			name: 'main',
			preferences: {
				mutingEmojis: [[{}, ['emoji-a', 'emoji-b'], {}]],
			} as any,
		};
		const initial = splitLegacyPreferenceProfile(baseProfile);
		const removed = splitLegacyPreferenceProfile({
			...baseProfile,
			modifiedAt: 200,
			preferences: {
				mutingEmojis: [[{}, ['emoji-a'], {}]],
			} as any,
		}, initial);
		const readded = splitLegacyPreferenceProfile({
			...baseProfile,
			modifiedAt: 300,
		}, removed);

		assert.deepEqual(readded.profileDocument.baseValues.mutingEmojis.itemAdditions, [{
			value: 'emoji-b',
			updatedAt: 300,
		}]);
		assert.equal(readded.profileDocument.baseValues.mutingEmojis.itemTombstones, undefined);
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

	test('does not resurrect an array item removed after the remote entry was written', () => {
		const makeDocument = (entry: unknown) => ({
			schemaVersion: 2 as const,
			id: 'profile-1',
			name: 'main',
			version: '1.0.0',
			modifiedAt: 200,
			baseValues: {
				mutingEmojis: entry,
			},
		});
		const merged = mergeProfileDocuments(
			makeDocument({
				value: ['emoji-a'],
				updatedAt: 200,
				itemTombstones: [{ value: 'emoji-b', updatedAt: 200 }],
			}) as any,
			makeDocument({
				value: ['emoji-a', 'emoji-b'],
				updatedAt: 100,
			}) as any,
		);

		assert.deepEqual(merged.merged.baseValues.mutingEmojis.value, ['emoji-a']);
		assert.deepEqual(merged.merged.baseValues.mutingEmojis.itemTombstones, [{ value: 'emoji-b', updatedAt: 200 }]);
	});

	test('keeps an array item explicitly re-added after a remote tombstone', () => {
		const makeDocument = (entry: unknown) => ({
			schemaVersion: 2 as const,
			id: 'profile-1',
			name: 'main',
			version: '1.0.0',
			modifiedAt: 300,
			baseValues: {
				mutingEmojis: entry,
			},
		});
		const merged = mergeProfileDocuments(
			makeDocument({
				value: ['emoji-a', 'emoji-x'],
				updatedAt: 300,
				itemAdditions: [{ value: 'emoji-x', updatedAt: 300 }],
			}) as any,
			makeDocument({
				value: ['emoji-a', 'emoji-x', 'emoji-y'],
				updatedAt: 250,
				itemTombstones: [{ value: 'emoji-x', updatedAt: 200 }],
			}) as any,
		);

		assert.deepEqual(merged.merged.baseValues.mutingEmojis.value, ['emoji-a', 'emoji-x', 'emoji-y']);
		assert.equal(merged.merged.baseValues.mutingEmojis.itemTombstones, undefined);
		assert.deepEqual(merged.merged.baseValues.mutingEmojis.itemAdditions, [{ value: 'emoji-x', updatedAt: 300 }]);
	});

	test('round-trips an unknown preference key named constructor', () => {
		const source = {
			id: 'profile-1',
			version: '1.0.0',
			type: 'main' as const,
			modifiedAt: 100,
			name: 'main',
			preferences: {
				constructor: [[{}, 'unknown-value', {}]],
			} as any,
		};
		const split = splitLegacyPreferenceProfile(source);
		const composed = composeLegacyPreferenceProfile(split.profileDocument, split.overlays, split.manifest);

		assert.deepEqual((composed.preferences as Record<string, unknown>)['constructor'], [[{
			server: null,
			account: null,
			device: null,
		}, 'unknown-value', {}]]);
	});

	test('keeps a tombstoned array item removed on another device when the stale entry is newer', () => {
		const makeDocument = (entry: unknown) => ({
			schemaVersion: 2 as const,
			id: 'profile-1',
			name: 'main',
			version: '1.0.0',
			modifiedAt: 200,
			baseValues: {
				mutingEmojis: entry,
			},
		});
		const merged = mergeProfileDocuments(
			makeDocument({
				value: ['emoji-a'],
				updatedAt: 200,
				itemTombstones: [{ value: 'emoji-x', updatedAt: 200 }],
			}) as any,
			makeDocument({
				value: ['emoji-a', 'emoji-x', 'emoji-y'],
				updatedAt: 300,
			}) as any,
		);

		assert.deepEqual(merged.merged.baseValues.mutingEmojis.value, ['emoji-a', 'emoji-y']);
		assert.deepEqual(merged.merged.baseValues.mutingEmojis.itemTombstones, [{ value: 'emoji-x', updatedAt: 200 }]);
	});

	test('does not put key-sync controlled values into the merged profile replica', () => {
		const makeDocument = (values: Record<string, unknown>) => ({
			schemaVersion: 2 as const,
			id: 'profile-1',
			name: 'main',
			version: '1.0.0',
			modifiedAt: 200,
			baseValues: values,
		});
		const manifest = {
			schemaVersion: 2 as const,
			profileId: 'profile-1',
			policies: {
				[serializeSyncSubject('theme', {})]: { enabled: true, updatedAt: 100 },
			},
			updatedAt: 100,
		};
		const merged = mergeProfileDocuments(
			makeDocument({ theme: { value: 'local', updatedAt: 200 } }) as any,
			makeDocument({ theme: { value: 'remote', updatedAt: 300 } }) as any,
			manifest,
		);

		assert.equal(merged.merged.baseValues.theme.value, 'local');
		assert.equal(merged.remoteChanged, true);
	});
});
