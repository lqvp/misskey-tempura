/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { formatJSTDateTimeMinutes } from './datetime.js';
import { deliverEarthquakeNotification } from './delivery.js';
import { getSoundTypeForIntensity, formatIntensity, intensityExceedsThreshold } from './intensity.js';
import { addToConnectionLog, addToDataLog } from './logs.js';
import { extractEarthquakeListEntries } from './validation.js';
import type { EarthquakeListEntry } from './types.js';

type TrackedEarthquakeInfo = {
	signature: string;
	updatedAt: number;
};

const events = new Map<string, TrackedEarthquakeInfo>();
let hasBaseline = false;
const MAX_TRACKED_EVENTS = 100;
const EVENT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function signature(entry: EarthquakeListEntry): string {
	return JSON.stringify([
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

function compactText(value: string, maxLength = 180): string {
	const compact = value.replace(/\s+/g, ' ').trim();
	if (compact.length <= maxLength) return compact;
	return `${compact.slice(0, maxLength)}…`;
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
	const info = compactText(entry.info);
	if (info) lines.push(info);
	return lines.join('\n');
}

function pruneEvents(now: number): void {
	for (const [eventId, event] of events) {
		if (now - event.updatedAt > EVENT_TTL_MS) events.delete(eventId);
	}
	while (events.size > MAX_TRACKED_EVENTS) {
		const oldest = events.keys().next().value;
		if (oldest == null) break;
		events.delete(oldest);
	}
}

function remember(entries: EarthquakeListEntry[], now: number): void {
	for (const entry of entries) {
		events.set(entry.EventID, { signature: signature(entry), updatedAt: now });
	}
}

/** Wolfx `jma_eqlist` の差分だけを確定地震情報として通知する。初回は baseline にする。 */
export function processWolfxEarthquakeInfoData(input: unknown, now = Date.now()): void {
	if ((input as { type?: unknown } | null)?.type !== 'jma_eqlist') return;

	const entries = extractEarthquakeListEntries(input);
	if (entries.length === 0) {
		addToConnectionLog('error', new Date(), '[jma_eqlist] Invalid earthquake list payload');
		return;
	}

	pruneEvents(now);

	if (!hasBaseline) {
		remember(entries, now);
		hasBaseline = true;
		addToConnectionLog('info', new Date(), `[jma_eqlist] Initialized baseline with ${entries.length} entries`);
		return;
	}

	for (const entry of entries) {
		const nextSignature = signature(entry);
		const existing = events.get(entry.EventID);
		if (existing?.signature === nextSignature) continue;

		events.set(entry.EventID, { signature: nextSignature, updatedAt: now });
		if (!intensityExceedsThreshold(entry.shindo)) continue;

		const message = formatEarthquakeInfoMessage(entry);
		deliverEarthquakeNotification(message, getSoundTypeForIntensity(entry.shindo, false, false));

		if ((prefer.s.earthquakeWarningLogLevel || 'none') === 'detailed') {
			addToDataLog('processed', new Date(), { source: 'jma_eqlist', eventId: entry.EventID, updated: existing != null });
		}
	}
}

/** テスト用: 確定地震情報の処理状態を初期化する。 */
export function resetEarthquakeInfoState(): void {
	events.clear();
	hasBaseline = false;
}
