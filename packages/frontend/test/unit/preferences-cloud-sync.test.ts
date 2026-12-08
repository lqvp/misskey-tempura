/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, test, assert } from 'vitest';
import { host } from '@@/js/config.js';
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

		await waitFor(() => written.length === 2 && running === 0);
		assert.equal(maxRunning, 1);
		assert.equal(written.length, 2);
		assert.deepEqual(written[1], ['mention']);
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

	test('serializes common and account-scope writes for the same preference', async () => {
		let running = 0;
		let maxRunning = 0;
		let resolveFirst!: () => void;
		const firstWrite = new Promise<void>(resolve => {
			resolveFirst = resolve;
		});
		const written: { scope: any; value: unknown }[] = [];
		const prefer = createPreferences(async ({ scope, value }) => {
			running++;
			maxRunning = Math.max(maxRunning, running);
			written.push({
				scope: structuredClone(scope),
				value: structuredClone(value),
			});
			if (written.length === 1) await firstWrite;
			running--;
		}, {
			account: { id: 'test-user' },
		});
		prefer.profile.preferences.postFormActions[0][2].sync = true;

		prefer.commit('postFormActions', ['poll']);
		await waitFor(() => written.length === 1);
		prefer.setAccountOverride('postFormActions');
		prefer.profile.preferences.postFormActions[1][2].sync = true;
		prefer.commit('postFormActions', ['mention']);
		assert.equal(maxRunning, 1);
		resolveFirst();

		await waitFor(() => written.length === 2 && running === 0);
		assert.equal(maxRunning, 1);
		assert.equal(written[0].scope.account ?? null, null);
		assert.equal(written[1].scope.account, 'test-user');
	});

	test('does not apply a cloud value fetched before a local edit', async () => {
		let resolveBulk!: (value: any) => void;
		const bulk = new Promise<any>(resolve => {
			resolveBulk = resolve;
		});
		const prefer = createPreferences(async () => {}, {
			load: () => ({
				id: 'test',
				version: 'test',
				type: 'main',
				modifiedAt: 0,
				name: '',
				preferences: {
					postFormActions: [[{}, [], { sync: true }]],
				},
			}),
			cloudGetBulk: () => bulk,
		});

		prefer.commit('postFormActions', ['poll']);
		resolveBulk({
			postFormActions: ['mention'],
		});
		await prefer.cloudReady;

		assert.deepEqual(prefer.s.postFormActions, ['poll']);
	});

	test('cancels a queued write when sync is disabled', async () => {
		let resolveFirst!: () => void;
		const firstWrite = new Promise<void>(resolve => {
			resolveFirst = resolve;
		});
		const written: unknown[] = [];
		const prefer = createPreferences(async ({ value }) => {
			written.push(structuredClone(value));
			if (written.length === 1) await firstWrite;
		});
		prefer.profile.preferences.postFormActions[0][2].sync = true;

		prefer.commit('postFormActions', ['poll']);
		await waitFor(() => written.length === 1);
		prefer.commit('postFormActions', ['mention']);
		prefer.disableSync('postFormActions');
		resolveFirst();
		await new Promise(resolve => setTimeout(resolve, 5));

		assert.equal(written.length, 1);
	});

	test('does not fetch cloud preference values while signed out', async () => {
		let fetched = false;
		const prefer = createPreferences(async () => {}, {
			load: () => ({
				id: 'test',
				version: 'test',
				type: 'main',
				modifiedAt: 0,
				name: '',
				preferences: {
					postFormActions: [[{}, [], { sync: true }]],
				},
			}),
			cloudGetBulk: async () => {
				fetched = true;
				return {};
			},
		});

		await prefer.cloudReady;
		assert.equal(fetched, false);
	});

	test('does not reject cloudReady when cloud preference fetching fails', async () => {
		const prefer = createPreferences(async () => {}, {
			account: { id: 'acct-a' },
			load: () => ({
				id: 'test',
				version: 'test',
				type: 'main',
				modifiedAt: 0,
				name: '',
				preferences: {
					postFormActions: [[{}, [], { sync: true }]],
				},
			}),
			cloudGetBulk: async () => {
				throw new Error('network unavailable');
			},
		});

		await prefer.cloudReady;
	});

	test('deletes only requested scoped values and keeps a fallback record', () => {
		const prefer = createPreferences(async () => {}, {
			account: { id: 'acct-a' },
		});
		prefer.profile.preferences.openaiToken = [
			[{}, 'base-token', {}],
			[{ server: host, account: 'acct-a' }, 'token-a', {}],
			[{ server: host, account: 'acct-b' }, 'token-b', {}],
		] as any;

		const removed = prefer.deleteScopedValues('openaiToken', [
			{ server: host, account: 'acct-a' },
			{},
		]);

		assert.equal(removed, true);
		assert.deepEqual(prefer.profile.preferences.openaiToken.map(([scope, value]) => [scope, value]), [
			[{ server: host, account: 'acct-b' }, 'token-b'],
			[{}, null],
		]);
		assert.equal(prefer.s.openaiToken, null);
	});

	test('preserves unknown preference keys while normalizing known keys', () => {
		const unknownRecord = [[{}, 'survives-v2-roundtrip', {}]];
		const prefer = createPreferences(async () => {}, {
			load: () => ({
				id: 'test',
				version: 'test',
				type: 'main',
				modifiedAt: 0,
				name: '',
				preferences: {
					unknownE2EKey: unknownRecord,
				},
			}),
		});

		assert.equal((prefer.profile.preferences as Record<string, unknown>).unknownE2EKey, unknownRecord);
		assert.equal(Array.isArray(prefer.profile.preferences.postFormActions), true);
	});
});
