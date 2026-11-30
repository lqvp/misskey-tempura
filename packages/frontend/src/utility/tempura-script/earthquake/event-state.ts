/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { intensityExceedsThreshold } from './intensity.js';
import { passesRegionFilter } from './region-filter.js';
import { isThrottled } from './throttle.js';
import type { EarthquakeAlertData } from './types.js';

interface TrackedEarthquakeEvent {
	lastSerial: number;
	notified: boolean;
	isFinal: boolean;
	isCancel: boolean;
	updatedAt: number;
}

export type EarthquakeReportDecision = {
	notify: boolean;
	reason:
		| 'notify'
		| 'training'
		| 'duplicate-report'
		| 'cancelled-event'
		| 'finished-event'
		| 'unnotified-cancellation'
		| 'below-intensity-threshold'
		| 'outside-region'
		| 'report-filtered'
		| 'throttled';
};

const events = new Map<string, TrackedEarthquakeEvent>();
const MAX_TRACKED_EVENTS = 100;
const EVENT_TTL_MS = 24 * 60 * 60 * 1000;

function pruneEvents(now: number): void {
	for (const [eventId, event] of events) {
		if (now - event.updatedAt > EVENT_TTL_MS) {
			events.delete(eventId);
		}
	}

	while (events.size > MAX_TRACKED_EVENTS) {
		const oldest = events.keys().next().value;
		if (oldest == null) break;
		events.delete(oldest);
	}
}

function passesReportFilter(data: EarthquakeAlertData): boolean {
	const filterMode = prefer.s.earthquakeWarningReportFilterMode || 'any';
	if ((filterMode === 'final' || filterMode === 'both') && prefer.s.earthquakeWarningFinalOnly && !data.isFinal) return false;

	const nth = prefer.s.earthquakeWarningReportNumber;

	switch (filterMode) {
		case 'nth':
			return nth != null && data.Serial === Number(nth);
		case 'final':
			return data.isFinal;
		case 'both':
			return (nth != null && data.Serial === Number(nth)) || data.isFinal;
		default:
			return true;
	}
}

/**
 * 報の順序とイベント終端を管理しながら、この報を通知するか決める。
 *
 * Wolfx は同一 EventID の続報を送るため、通知可否とは独立に
 * 最後に処理した Serial を先に記録する。これにより最初の報が弱くても、
 * 後続の強い報や最終報を正しく判定できる。
 */
export function consumeEarthquakeReport(data: EarthquakeAlertData, now = Date.now()): EarthquakeReportDecision {
	if (data.isTraining && prefer.s.earthquakeWarningIgnoreTraining) {
		return { notify: false, reason: 'training' };
	}

	pruneEvents(now);

	const existing = events.get(data.EventID);
	if (existing) {
		if (data.Serial <= existing.lastSerial) {
			return { notify: false, reason: 'duplicate-report' };
		}
		if (existing.isCancel) {
			return { notify: false, reason: 'cancelled-event' };
		}
		if (existing.isFinal && !data.isCancel) {
			return { notify: false, reason: 'finished-event' };
		}
	}

	const tracked: TrackedEarthquakeEvent = {
		lastSerial: data.Serial,
		notified: existing?.notified ?? false,
		isFinal: data.isFinal,
		isCancel: data.isCancel,
		updatedAt: now,
	};
	events.set(data.EventID, tracked);

	// キャンセル報は震度や報フィルタより優先する。ただし一度も通知していない
	// イベントの取消を出しても意味がないので畳み込む。
	if (data.isCancel) {
		return tracked.notified
			? { notify: true, reason: 'notify' }
			: { notify: false, reason: 'unnotified-cancellation' };
	}

	if (!intensityExceedsThreshold(data.MaxIntensity)) {
		return { notify: false, reason: 'below-intensity-threshold' };
	}

	if (prefer.s.enableEarthquakeWarningRegionFilter && !passesRegionFilter(data)) {
		return { notify: false, reason: 'outside-region' };
	}

	if (!passesReportFilter(data)) {
		return { notify: false, reason: 'report-filtered' };
	}

	if (isThrottled(data.EventID, now)) {
		return { notify: false, reason: 'throttled' };
	}

	tracked.notified = true;
	return { notify: true, reason: 'notify' };
}

/** テスト用: イベント処理状態を初期化する。 */
export function resetEarthquakeEventState(): void {
	events.clear();
}

/** テスト用: 現在のイベント状態のスナップショットを返す。 */
export function getEarthquakeEventStateSnapshot(): ReadonlyMap<string, Readonly<TrackedEarthquakeEvent>> {
	return new Map(events);
}
