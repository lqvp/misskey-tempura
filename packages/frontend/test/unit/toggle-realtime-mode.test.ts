/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { toggleRealtimeModeAndReload, type RealtimeModeStore } from '@/utility/toggle-realtime-mode.js';

function deferred<T>() {
	let resolve!: (value: T | PromiseLike<T>) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function createStore(initial: boolean, setImpl: (value: boolean) => Promise<void>) {
	const store: RealtimeModeStore & { s: { realtimeMode: boolean } } = {
		s: { realtimeMode: initial },
		set: vi.fn((_key: 'realtimeMode', value: boolean) => {
			// Pizzax.set と同様に状態は同期的に更新される
			store.s.realtimeMode = value;
			return setImpl(value);
		}),
	};
	return store;
}

describe('toggleRealtimeModeAndReload', () => {
	test('does not reload until store.set resolves', async () => {
		const pending = deferred<void>();
		const store = createStore(true, () => pending.promise);
		const reload = vi.fn();

		const promise = toggleRealtimeModeAndReload(store, reload);

		await Promise.resolve();
		expect(reload).not.toHaveBeenCalled();

		pending.resolve();
		await promise;

		expect(reload).toHaveBeenCalledTimes(1);
	});

	test('reloads even when store.set rejects', async () => {
		const error = new Error('idb write failed');
		const store = createStore(true, () => Promise.reject(error));
		const reload = vi.fn();
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

		try {
			await toggleRealtimeModeAndReload(store, reload);
			expect(consoleError).toHaveBeenCalledWith('Failed to persist realtimeMode', error);
		} finally {
			consoleError.mockRestore();
		}

		expect(reload).toHaveBeenCalledTimes(1);
	});

	test('flips the existing realtimeMode value', async () => {
		const onStore = createStore(true, () => Promise.resolve());
		const onReload = vi.fn();
		await toggleRealtimeModeAndReload(onStore, onReload);
		expect(onStore.set).toHaveBeenCalledWith('realtimeMode', false);
		expect(onStore.s.realtimeMode).toBe(false);
		expect(onReload).toHaveBeenCalledTimes(1);

		const offStore = createStore(false, () => Promise.resolve());
		const offReload = vi.fn();
		await toggleRealtimeModeAndReload(offStore, offReload);
		expect(offStore.set).toHaveBeenCalledWith('realtimeMode', true);
		expect(offStore.s.realtimeMode).toBe(true);
		expect(offReload).toHaveBeenCalledTimes(1);
	});
});
