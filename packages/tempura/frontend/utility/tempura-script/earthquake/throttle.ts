/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { SnapshotDiffTracker } from '@tempura/frontend/utility/tempura-script/earthquake/snapshot-diff-tracker.js';

const MAX_RECENT_ALERTS = 100;

class NotificationThrottle {
	private readonly recentAlerts = new SnapshotDiffTracker({
		maxEntries: MAX_RECENT_ALERTS,
		expireAtTtl: true,
	});

	public isThrottled(eventId: string, now = Date.now()): boolean {
		if (!eventId) return false;

		const throttleMs = this.windowMs();
		if (throttleMs <= 0) return false;

		const existing = this.recentAlerts.get(eventId);
		const lastNotifiedAt = existing?.lastNotifiedAt ?? existing?.updatedAt;
		if (lastNotifiedAt != null && now - lastNotifiedAt < throttleMs) return true;

		if (existing == null) {
			this.recentAlerts.record({ key: eventId, signature: 'notified', state: {} }, now);
		}
		this.recentAlerts.markNotified(eventId, now, { touchUpdatedAt: true });
		this.recentAlerts.prune(now, throttleMs);
		return false;
	}

	public reset(): void {
		this.recentAlerts.reset();
	}

	private windowMs(): number {
		const seconds = prefer.s.earthquakeWarningThrottleTime ?? 60;
		return Math.max(0, Number(seconds) || 0) * 1000;
	}
}

const throttle = new NotificationThrottle();

/** 同一地震IDの連続通知だけを抑制する。Serial 重複排除は event-state 側の責務。 */
export function isThrottled(eventId: string, now = Date.now()): boolean {
	return throttle.isThrottled(eventId, now);
}

export function resetThrottleState(): void {
	throttle.reset();
}
