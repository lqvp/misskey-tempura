/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';

const MAX_RECENT_ALERTS = 100;

class NotificationThrottle {
	private readonly recentAlerts = new Map<string, number>();

	public isThrottled(eventId: string, now = Date.now()): boolean {
		if (!eventId) return false;

		const throttleMs = this.windowMs();
		if (throttleMs <= 0) return false;

		const lastTime = this.recentAlerts.get(eventId);
		if (lastTime != null && now - lastTime < throttleMs) return true;

		this.recentAlerts.set(eventId, now);
		this.prune(now, throttleMs);
		return false;
	}

	public reset(): void {
		this.recentAlerts.clear();
	}

	private windowMs(): number {
		const seconds = prefer.s.earthquakeWarningThrottleTime ?? 60;
		return Math.max(0, Number(seconds) || 0) * 1000;
	}

	private prune(now: number, throttleMs: number): void {
		for (const [key, timestamp] of this.recentAlerts) {
			if (now - timestamp >= throttleMs) this.recentAlerts.delete(key);
		}
		while (this.recentAlerts.size > MAX_RECENT_ALERTS) {
			const oldestKey = this.recentAlerts.keys().next().value;
			if (oldestKey == null) break;
			this.recentAlerts.delete(oldestKey);
		}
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
