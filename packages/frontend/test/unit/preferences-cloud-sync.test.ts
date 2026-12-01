/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, test, assert } from 'vitest';
import { PreferencesManager } from '@/preferences/manager.js';

function createPreferences(cloudSet: (ctx: { key: string; scope: unknown; value: unknown }) => Promise<void>): PreferencesManager {
	return new PreferencesManager({
		load: () => null,
		save: () => {},
		cloudGetBulk: async () => ({}),
		cloudGet: async () => null,
		cloudSet,
	}, null);
}

async function waitFor(condition: () => boolean): Promise<void> {
	for (let i = 0; i < 100; i++) {
		if (condition()) return;
		await new Promise(resolve => setTimeout(resolve, 1));
	}
	throw new Error('Timed out waiting for condition');
}

describe('preferences cloud sync', () => {
	test('serializes consecutive writes for the same preference', async () => {
		let running = 0;
		let maxRunning = 0;
		const written: unknown[] = [];
		const prefer = createPreferences(async ({ value }) => {
			running++;
			maxRunning = Math.max(maxRunning, running);
			await new Promise(resolve => setTimeout(resolve, 2));
			written.push(structuredClone(value));
			running--;
		});
		prefer.profile.preferences.postFormActions[0][2].sync = true;

		prefer.commit('postFormActions', ['poll']);
		prefer.commit('postFormActions', ['poll', 'mention']);

		await waitFor(() => written.length === 2);
		assert.equal(maxRunning, 1);
		assert.deepEqual(written[1], ['poll', 'mention']);
	});
});
