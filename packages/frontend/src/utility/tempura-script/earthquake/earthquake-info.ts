/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { BaselineCoordinator } from './baseline.js';
import { formatJSTDateTimeMinutes } from './datetime.js';
import { deliverEarthquakeNotification } from './delivery.js';
import { getSoundTypeForIntensity, formatIntensity, intensityExceedsThreshold } from './intensity.js';
import { addToConnectionLog, addToDataLog } from './logs.js';
import { compactWhitespace, errorMessage, stableJson } from './shared.js';
import { extractEarthquakeListEntries } from './validation.js';
import type { EarthquakeListEntry } from './types.js';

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
	private readonly events = new Map<string, { signature: string; updatedAt: number }>();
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

		this.prune();
		if (!this.baseline.isReady()) {
			this.remember(entries, now);
			this.baseline.markReady();
			addToConnectionLog('info', new Date(), `[jma_eqlist] Initialized baseline with ${entries.length} entries`);
			return;
		}

		for (const entry of entries) {
			const nextSignature = signature(entry);
			const existing = this.events.get(entry.EventID);
			if (existing?.signature === nextSignature) continue;

			this.events.set(entry.EventID, { signature: nextSignature, updatedAt: now });
			if (!intensityExceedsThreshold(entry.shindo)) continue;

			deliverEarthquakeNotification(
				formatEarthquakeInfoMessage(entry),
				getSoundTypeForIntensity(entry.shindo, false, false),
			);
			this.logProcessed({ source: 'jma_eqlist', eventId: entry.EventID, updated: existing != null });
		}
	}

	public reset(): void {
		this.events.clear();
		this.baseline.reset();
	}

	private remember(entries: EarthquakeListEntry[], now: number): void {
		for (const entry of entries) {
			this.events.set(entry.EventID, { signature: signature(entry), updatedAt: now });
		}
	}

	private prune(): void {
		while (this.events.size > MAX_TRACKED_EVENTS) {
			const oldest = this.events.keys().next().value;
			if (oldest == null) break;
			this.events.delete(oldest);
		}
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
