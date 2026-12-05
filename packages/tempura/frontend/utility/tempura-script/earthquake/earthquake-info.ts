/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { BaselineCoordinator, SnapshotDiffTracker } from '@tempura/frontend/utility/tempura-script/earthquake/snapshot-diff-tracker.js';
import { formatJSTDateTimeMinutes } from '@tempura/frontend/utility/tempura-script/earthquake/datetime.js';
import { deliverEarthquakeNotification } from '@tempura/frontend/utility/tempura-script/earthquake/delivery.js';
import { formatIntensity, intensityExceedsThreshold } from '@tempura/frontend/utility/tempura-script/earthquake/intensity.js';
import { addToConnectionLog, addToDataLog } from '@tempura/frontend/utility/tempura-script/earthquake/logs.js';
import { compactWhitespace, errorMessage, stableJson } from '@tempura/frontend/utility/tempura-script/earthquake/shared.js';
import { extractEarthquakeListEntries } from '@tempura/frontend/utility/tempura-script/earthquake/validation.js';
import type { EarthquakeListEntry } from '@tempura/frontend/utility/tempura-script/earthquake/types.js';

const MAX_TRACKED_EVENTS = 100;

type PendingPayload = {
	payload: unknown;
	now: number;
};

function signature(entry: EarthquakeListEntry): string {
	return stableJson([
		entry.Title,
		entry.time_full,
		entry.location,
		entry.magnitude,
		entry.shindo,
		entry.max_lpgm ?? '',
		entry.depth,
		entry.latitude,
		entry.longitude,
		entry.info,
	]);
}

export function formatEarthquakeInfoMessage(entry: EarthquakeListEntry): string {
	const lines = [
		'【地震情報】',
		`発生時刻: ${formatJSTDateTimeMinutes(entry.time_full || entry.time)}`,
		`震源地: ${entry.location || '不明'}`,
	];
	const details = [
		entry.magnitude && entry.magnitude !== '0.0' ? `M${entry.magnitude}` : '',
		entry.depth && entry.depth !== '0km' ? `深さ${entry.depth}` : '',
	].filter(Boolean).join(' ');
	if (details) lines.push(details);
	lines.push(`最大震度: ${formatIntensity(entry.shindo)}`);
	if (entry.max_lpgm) lines.push(`最大長周期地震動階級: ${entry.max_lpgm}`);
	const info = compactWhitespace(entry.info, 180);
	if (info) lines.push(info);
	return lines.join('\n');
}

class EarthquakeInfoProcessor {
	private readonly events = new SnapshotDiffTracker({ maxEntries: MAX_TRACKED_EVENTS });
	private readonly baseline = new BaselineCoordinator<PendingPayload>(pending => {
		this.process(pending.payload, pending.now);
	});

	public initializeBaseline(): void {
		this.baseline.initialize(async () => {
			try {
				const response = await window.fetch('https://api.wolfx.jp/jma_eqlist.json', { cache: 'no-store' });
				if (!response.ok) throw new Error(`Failed to fetch earthquake baseline: ${response.status}`);
				const entries = extractEarthquakeListEntries(await response.json());
				this.remember(entries, Date.now());
				addToConnectionLog('info', new Date(), `[jma_eqlist] Initialized baseline with ${entries.length} entries`);
				return true;
			} catch (error) {
				addToConnectionLog('error', new Date(), `[jma_eqlist] Failed to initialize baseline: ${errorMessage(error)}`);
				return false;
			}
		});
	}

	public process(input: unknown, now = Date.now()): void {
		if ((input as { type?: unknown } | null)?.type !== 'jma_eqlist') return;
		if (this.baseline.deferIfLoading({ payload: input, now })) return;

		const entries = extractEarthquakeListEntries(input);
		if (entries.length === 0) {
			addToConnectionLog('error', new Date(), '[jma_eqlist] Invalid earthquake list payload');
			return;
		}

		this.events.prune(now);
		if (!this.baseline.isReady()) {
			this.remember(entries, now);
			this.baseline.markReady();
			addToConnectionLog('info', new Date(), `[jma_eqlist] Initialized baseline with ${entries.length} entries`);
			return;
		}

		for (const entry of entries) {
			const transition = this.events.record({
				key: entry.EventID,
				signature: signature(entry),
				state: {},
			}, now);
			if (!transition.changed) continue;
			if (!intensityExceedsThreshold(entry.shindo)) continue;

			deliverEarthquakeNotification(formatEarthquakeInfoMessage(entry));
			this.events.markNotified(entry.EventID, now);
			this.logProcessed({ source: 'jma_eqlist', eventId: entry.EventID, updated: transition.prior != null });
		}
	}

	public reset(): void {
		this.events.reset();
		this.baseline.reset();
	}

	private remember(entries: EarthquakeListEntry[], now: number): void {
		this.events.remember(entries.map(entry => ({
			key: entry.EventID,
			signature: signature(entry),
			state: {},
		})), now);
	}

	private logProcessed(data: unknown): void {
		if ((prefer.s.earthquakeWarningLogLevel || 'none') === 'detailed') {
			addToDataLog('processed', new Date(), data);
		}
	}
}

const processor = new EarthquakeInfoProcessor();

/** 接続直後の履歴を REST snapshot から baseline 化し、最初の新着を誤って捨てないようにする。 */
export function initializeEarthquakeInfoBaseline(): void {
	processor.initializeBaseline();
}

/** Wolfx `jma_eqlist` の差分だけを確定地震情報として通知する。初回履歴は baseline にする。 */
export function processWolfxEarthquakeInfoData(input: unknown, now = Date.now()): void {
	processor.process(input, now);
}

export function resetEarthquakeInfoState(): void {
	processor.reset();
}
