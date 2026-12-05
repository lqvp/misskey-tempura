/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { intensityExceedsThreshold } from '@tempura/frontend/utility/tempura-script/earthquake/intensity.js';
import { passesRegionFilter } from '@tempura/frontend/utility/tempura-script/earthquake/region-filter.js';
import { stableJson } from '@tempura/frontend/utility/tempura-script/earthquake/shared.js';
import { SnapshotDiffTracker } from '@tempura/frontend/utility/tempura-script/earthquake/snapshot-diff-tracker.js';
import { isThrottled } from '@tempura/frontend/utility/tempura-script/earthquake/throttle.js';
import type { TrackedSnapshotEntry } from '@tempura/frontend/utility/tempura-script/earthquake/snapshot-diff-tracker.js';
import type { EarthquakeAlertData } from '@tempura/frontend/utility/tempura-script/earthquake/types.js';

type EarthquakeEventSnapshotState = {
	lastSerial: number;
	isFinal: boolean;
	isCancel: boolean;
};

export type TrackedEarthquakeEvent = EarthquakeEventSnapshotState & {
	notified: boolean;
	updatedAt: number;
};

type TrackedEarthquakeSnapshot = Readonly<TrackedSnapshotEntry<EarthquakeEventSnapshotState>>;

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
	private readonly events = new SnapshotDiffTracker<EarthquakeEventSnapshotState>({
		maxEntries: MAX_TRACKED_EVENTS,
		ttlMs: EVENT_TTL_MS,
	});

	public consume(data: EarthquakeAlertData, now = Date.now()): EarthquakeReportDecision {
		if (data.isTraining && prefer.s.earthquakeWarningIgnoreTraining) {
			return { notify: false, reason: 'training' };
		}

		this.events.prune(now);
		const existing = this.events.get(data.EventID);
		const terminalReason = this.terminalReason(data, existing);
		if (terminalReason != null) return { notify: false, reason: terminalReason };

		const tracked = this.events.record({
			key: data.EventID,
			signature: stableJson([data.Serial, data.isFinal, data.isCancel]),
			state: {
				lastSerial: data.Serial,
				isFinal: data.isFinal,
				isCancel: data.isCancel,
			},
		}, now).current;

		if (data.isCancel) {
			return tracked.notified
				? { notify: true, reason: 'notify' }
				: { notify: false, reason: 'unnotified-cancellation' };
		}
		if (!intensityExceedsThreshold(data.MaxIntensity)) return { notify: false, reason: 'below-intensity-threshold' };
		if (prefer.s.enableEarthquakeWarningRegionFilter && !passesRegionFilter(data)) return { notify: false, reason: 'outside-region' };
		if (!passesReportFilter(data)) return { notify: false, reason: 'report-filtered' };
		if (isThrottled(data.EventID, now)) return { notify: false, reason: 'throttled' };

		this.events.markNotified(data.EventID, now);
		return { notify: true, reason: 'notify' };
	}

	public reset(): void {
		this.events.reset();
	}

	public snapshot(): ReadonlyMap<string, Readonly<TrackedEarthquakeEvent>> {
		return new Map([...this.events.snapshot()].map(([eventId, event]) => [eventId, {
			lastSerial: event.state.lastSerial,
			notified: event.notified,
			isFinal: event.state.isFinal,
			isCancel: event.state.isCancel,
			updatedAt: event.updatedAt,
		}]));
	}

	private terminalReason(
		data: EarthquakeAlertData,
		existing: TrackedEarthquakeSnapshot | undefined,
	): EarthquakeReportDecision['reason'] | null {
		if (existing == null) return null;
		if (data.Serial <= existing.state.lastSerial) return 'duplicate-report';
		if (existing.state.isCancel) return 'cancelled-event';
		if (existing.state.isFinal && !data.isCancel) return 'finished-event';
		return null;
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
