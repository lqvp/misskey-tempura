/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, it, vi } from 'vitest';
import { BaselineCoordinator, SnapshotDiffTracker } from '@tempura/frontend/utility/tempura-script/earthquake/snapshot-diff-tracker.js';
import type { SnapshotDiffTrackerOptions } from '@tempura/frontend/utility/tempura-script/earthquake/snapshot-diff-tracker.js';

type TestState = {
	value: string;
};

function makeTracker(options: Partial<SnapshotDiffTrackerOptions> = {}): SnapshotDiffTracker<TestState> {
	return new SnapshotDiffTracker<TestState>({
		maxEntries: 100,
		...options,
	});
}

function record(key: string, signature = key, value = signature): { key: string; signature: string; state: TestState } {
	return { key, signature, state: { value } };
}

describe('earthquake/SnapshotDiffTracker', () => {
	it('新規 entry を記録し、同一 signature の再送では時刻と state を更新しない', () => {
		const tracker = makeTracker();
		const first = tracker.record(record('event-1', 'sig-1', 'first'), 1000);
		expect(first.changed).toBe(true);
		expect(first.prior).toBeUndefined();

		const duplicate = tracker.record(record('event-1', 'sig-1', 'ignored'), 2000);
		expect(duplicate.changed).toBe(false);
		expect(duplicate.current.updatedAt).toBe(1000);
		expect(duplicate.current.state.value).toBe('first');
	});

	it('signature 変更時は通知済み情報を引き継ぎつつ state と updatedAt を更新する', () => {
		const tracker = makeTracker();
		tracker.record(record('event-1', 'sig-1', 'first'), 1000);
		tracker.markNotified('event-1', 1500);

		const updated = tracker.record(record('event-1', 'sig-2', 'second'), 2000);
		expect(updated.changed).toBe(true);
		expect(updated.prior?.signature).toBe('sig-1');
		expect(updated.current).toMatchObject({
			signature: 'sig-2',
			notified: true,
			updatedAt: 2000,
			lastNotifiedAt: 1500,
		});
		expect(updated.current.state.value).toBe('second');
	});

	it('markNotified は updatedAt を変えずに通知済み時刻だけ記録する', () => {
		const tracker = makeTracker();
		tracker.record(record('event-1'), 1000);
		const notified = tracker.markNotified('event-1', 2000);

		expect(notified).toMatchObject({
			notified: true,
			updatedAt: 1000,
			lastNotifiedAt: 2000,
		});
	});

	it('updateState は signature と時刻を保ち、touchUpdatedAt 指定時だけ通知と一緒に更新時刻を進める', () => {
		const tracker = makeTracker();
		tracker.record(record('event-1', 'sig-1', 'first'), 1000);
		tracker.updateState('event-1', { value: 'merged' });

		let current = tracker.get('event-1');
		expect(current).toMatchObject({ signature: 'sig-1', updatedAt: 1000 });
		expect(current?.state.value).toBe('merged');

		tracker.markNotified('event-1', 3000, { touchUpdatedAt: true });
		current = tracker.get('event-1');
		expect(current).toMatchObject({ signature: 'sig-1', updatedAt: 3000, lastNotifiedAt: 3000 });
		expect(current?.state.value).toBe('merged');
	});

	it('remember は baseline entry を通知済み情報を残して一括記録する', () => {
		const tracker = makeTracker();
		tracker.record(record('event-1', 'old', 'old'), 1000);
		tracker.markNotified('event-1', 1500);
		tracker.remember([
			record('event-1', 'baseline-1', 'baseline'),
			record('event-2', 'baseline-2', 'new'),
		], 2000);

		expect(tracker.get('event-1')).toMatchObject({
			signature: 'baseline-1',
			notified: true,
			updatedAt: 2000,
			lastNotifiedAt: 1500,
		});
		expect(tracker.get('event-2')).toMatchObject({
			signature: 'baseline-2',
			notified: false,
			updatedAt: 2000,
			lastNotifiedAt: null,
		});
	});

	it('TTL は既定で超過時だけ期限切れにし、expireAtTtl ではちょうど TTL の entry も消す', () => {
		const strict = makeTracker({ ttlMs: 1000 });
		strict.record(record('event-1'), 1000);
		strict.prune(2000);
		expect(strict.get('event-1')).toBeDefined();
		strict.prune(2001);
		expect(strict.get('event-1')).toBeUndefined();

		const inclusive = makeTracker({ ttlMs: 1000, expireAtTtl: true });
		inclusive.record(record('event-1'), 1000);
		inclusive.prune(2000);
		expect(inclusive.get('event-1')).toBeUndefined();
	});

	it('最大件数を超えたときは挿入順の古い entry から prune する', () => {
		const tracker = makeTracker({ maxEntries: 2 });
		tracker.record(record('event-1'), 1000);
		tracker.record(record('event-2'), 2000);
		tracker.record(record('event-3'), 3000);
		tracker.prune(3000);

		expect(tracker.get('event-1')).toBeUndefined();
		expect(tracker.get('event-2')).toBeDefined();
		expect(tracker.get('event-3')).toBeDefined();
	});

	it('reset で全 entry を消す', () => {
		const tracker = makeTracker();
		tracker.record(record('event-1'), 1000);
		tracker.reset();
		expect(tracker.snapshot().size).toBe(0);
	});
});

describe('earthquake/BaselineCoordinator', () => {
	it('baseline 読込中の payload を最新1件だけ初期化後へ流す', async () => {
		const flushed: string[] = [];
		const coordinator = new BaselineCoordinator<string>(payload => flushed.push(payload));
		let resolveLoad!: (value: boolean) => void;
		const loadPromise = new Promise<boolean>(resolve => {
			resolveLoad = resolve;
		});

		coordinator.initialize(() => loadPromise);
		expect(coordinator.deferIfLoading('first')).toBe(true);
		expect(coordinator.deferIfLoading('latest')).toBe(true);

		resolveLoad(true);
		await vi.waitFor(() => {
			expect(flushed).toEqual(['latest']);
		});
		expect(coordinator.isReady()).toBe(true);
	});

	it('baseline 読込失敗時は ready にせず保留 payload を再評価できる', async () => {
		const flushed: string[] = [];
		const coordinator = new BaselineCoordinator<string>(payload => flushed.push(payload));

		coordinator.initialize(async () => false);
		coordinator.deferIfLoading('fallback');
		await vi.waitFor(() => {
			expect(flushed).toEqual(['fallback']);
		});
		expect(coordinator.isReady()).toBe(false);
	});
});
