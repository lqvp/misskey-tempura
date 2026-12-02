/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { intensityExceedsThreshold } from './intensity.js';
import { passesRegionFilter } from './region-filter.js';
import { isThrottled } from './throttle.js';
import type { EarthquakeAlertData } from './types.js';

export interface TrackedEarthquakeEvent {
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

const MAX_TRACKED_EVENTS = 100;
const EVENT_TTL_MS = 24 * 60 * 60 * 1000;

function passesReportFilter(data: EarthquakeAlertData): boolean {
	const filterMode = prefer.s.earthquakeWarningReportFilterMode || 'any';
	if ((filterMode === 'final' || filterMode === 'both') && prefer.s.earthquakeWarningFinalOnly && !data.isFinal) return false;

	const nth = prefer.s.earthquakeWarningReportNumber;
	switch (filterMode) {
		case 'nth': return nth != null && data.Serial === Number(nth);
		case 'final': return data.isFinal;
		case 'both': return (nth != null && data.Serial === Number(nth)) || data.isFinal;
		default: return true;
	}
}

class EarthquakeEventTracker {
	private readonly events = new Map<string, TrackedEarthquakeEvent>();

	public consume(data: EarthquakeAlertData, now = Date.now()): EarthquakeReportDecision {
		if (data.isTraining && prefer.s.earthquakeWarningIgnoreTraining) {
			return { notify: false, reason: 'training' };
		}

		this.prune(now);
		const existing = this.events.get(data.EventID);
		const terminalReason = this.terminalReason(data, existing);
		if (terminalReason != null) return { notify: false, reason: terminalReason };

		const tracked: TrackedEarthquakeEvent = {
			lastSerial: data.Serial,
			notified: existing?.notified ?? false,
			isFinal: data.isFinal,
			isCancel: data.isCancel,
			updatedAt: now,
		};
		this.events.set(data.EventID, tracked);

		if (data.isCancel) {
			return tracked.notified
				? { notify: true, reason: 'notify' }
				: { notify: false, reason: 'unnotified-cancellation' };
		}
		if (!intensityExceedsThreshold(data.MaxIntensity)) return { notify: false, reason: 'below-intensity-threshold' };
		if (prefer.s.enableEarthquakeWarningRegionFilter && !passesRegionFilter(data)) return { notify: false, reason: 'outside-region' };
		if (!passesReportFilter(data)) return { notify: false, reason: 'report-filtered' };
		if (isThrottled(data.EventID, now)) return { notify: false, reason: 'throttled' };

		tracked.notified = true;
		return { notify: true, reason: 'notify' };
	}

	public reset(): void {
		this.events.clear();
	}

	public snapshot(): ReadonlyMap<string, Readonly<TrackedEarthquakeEvent>> {
		return new Map(this.events);
	}

	private terminalReason(
		data: EarthquakeAlertData,
		existing: TrackedEarthquakeEvent | undefined,
	): EarthquakeReportDecision['reason'] | null {
		if (existing == null) return null;
		if (data.Serial <= existing.lastSerial) return 'duplicate-report';
		if (existing.isCancel) return 'cancelled-event';
		if (existing.isFinal && !data.isCancel) return 'finished-event';
		return null;
	}

	private prune(now: number): void {
		for (const [eventId, event] of this.events) {
			if (now - event.updatedAt > EVENT_TTL_MS) this.events.delete(eventId);
		}
		while (this.events.size > MAX_TRACKED_EVENTS) {
			const oldest = this.events.keys().next().value;
			if (oldest == null) break;
			this.events.delete(oldest);
		}
	}
}

const tracker = new EarthquakeEventTracker();

/** 報の順序とイベント終端を管理しながら、この報を通知するか決める。 */
export function consumeEarthquakeReport(data: EarthquakeAlertData, now = Date.now()): EarthquakeReportDecision {
	return tracker.consume(data, now);
}

export function resetEarthquakeEventState(): void {
	tracker.reset();
}

export function getEarthquakeEventStateSnapshot(): ReadonlyMap<string, Readonly<TrackedEarthquakeEvent>> {
	return tracker.snapshot();
}
