/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, test, assert } from 'vitest';
import { PreferencesManager } from '@/preferences/manager.js';

function createPreferences(
	cloudSet: (ctx: { key: string; scope: any; value: unknown }) => Promise<void>,
	options: {
		load?: () => any;
		save?: (ctx: { profile: unknown }) => void;
		cloudGetBulk?: () => Promise<any>;
		account?: { id: string } | null;
	} = {},
): PreferencesManager {
	return new PreferencesManager({
		load: options.load ?? (() => null),
		save: options.save ?? (() => {}),
		cloudGetBulk: options.cloudGetBulk ?? (async () => ({})),
		cloudGet: async () => null,
		cloudSet,
	}, options.account ?? null);
}

async function waitFor(condition: () => boolean): Promise<void> {
	for (let i = 0; i < 100; i++) {
		if (condition()) return;
		await new Promise(resolve => setTimeout(resolve, 1));
	}
	throw new Error('Timed out waiting for condition');
}

describe('preferences cloud sync', () => {
	test('serializes consecutive writes and coalesces pending values', async () => {
		let running = 0;
		let maxRunning = 0;
		let resolveFirst!: () => void;
		const firstWrite = new Promise<void>(resolve => {
			resolveFirst = resolve;
		});
		const written: unknown[] = [];
		const prefer = createPreferences(async ({ value }) => {
			running++;
			maxRunning = Math.max(maxRunning, running);
			written.push(structuredClone(value));
			if (written.length === 1) await firstWrite;
			running--;
		});
		prefer.profile.preferences.postFormActions[0][2].sync = true;

		prefer.commit('postFormActions', ['poll']);
		await waitFor(() => written.length === 1);
		prefer.commit('postFormActions', ['poll', 'mention']);
		prefer.commit('postFormActions', ['mention']);
		resolveFirst();

		await waitFor(() => written.length === 2 && prefer.profile.preferences.postFormActions[0][2].syncPending !== true);
		assert.equal(maxRunning, 1);
		assert.equal(written.length, 2);
		assert.deepEqual(written[1], ['mention']);
	});

	test('keeps and retries a locally pending value instead of overwriting it from cloud', async () => {
		let savedProfile: string | null = null;
		const first = createPreferences(async () => new Promise<void>(() => {}), {
			save: ({ profile }) => {
				savedProfile = JSON.stringify(profile);
			},
		});
		first.profile.preferences.postFormActions[0][2].sync = true;
		first.commit('postFormActions', ['poll']);
		await waitFor(() => savedProfile?.includes('"syncPending":true') ?? false);

		const retried: unknown[] = [];
		const reloaded = createPreferences(async ({ value }) => {
			retried.push(structuredClone(value));
		}, {
			load: () => JSON.parse(savedProfile!),
			cloudGetBulk: async () => ({
				postFormActions: [],
			}),
		});

		await reloaded.cloudReady;
		assert.deepEqual(reloaded.s.postFormActions, ['poll']);
		await waitFor(() => retried.length === 1);
		assert.deepEqual(retried[0], ['poll']);
	});

	test('writes a pending common-scope edit after account override is enabled', async () => {
		let resolveFirst!: () => void;
		const firstWrite = new Promise<void>(resolve => {
			resolveFirst = resolve;
		});
		const writes: { scope: any; value: unknown }[] = [];
		const prefer = createPreferences(async ({ scope, value }) => {
			writes.push({
				scope: structuredClone(scope),
				value: structuredClone(value),
			});
			if (writes.length === 1) await firstWrite;
		}, {
			account: { id: 'test-user' },
		});
		prefer.profile.preferences.postFormActions[0][2].sync = true;

		prefer.commit('postFormActions', ['poll']);
		await waitFor(() => writes.length === 1);
		prefer.commit('postFormActions', ['mention']);
		prefer.setAccountOverride('postFormActions');
		resolveFirst();

		await waitFor(() => writes.length === 2);
		assert.equal(writes[1].scope.account ?? null, null);
		assert.deepEqual(writes[1].value, ['mention']);
	});
});
