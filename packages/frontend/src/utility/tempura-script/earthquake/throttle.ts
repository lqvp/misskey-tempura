/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';

const recentAlerts = new Map<string, number>();
const MAX_RECENT_ALERTS = 100;

function throttleTimeMs(): number {
	const seconds = prefer.s.earthquakeWarningThrottleTime ?? 60;
	return Math.max(0, Number(seconds) || 0) * 1000;
}

/**
 * 通知抑制: 同じ地震IDの通知を一定時間内にスキップする。
 * 報の重複排除自体は event-state.ts が Serial 単位で行い、ここでは
 * 連続通知の間隔だけを制御する。
 */
export function isThrottled(eventId: string, now = Date.now()): boolean {
	if (!eventId) return false;

	const throttleMs = throttleTimeMs();
	if (throttleMs <= 0) return false;

	const lastTime = recentAlerts.get(eventId);
	if (lastTime != null && now - lastTime < throttleMs) {
		return true;
	}

	recentAlerts.set(eventId, now);

	for (const [key, timestamp] of recentAlerts) {
		if (now - timestamp >= throttleMs) {
			recentAlerts.delete(key);
		}
	}

	while (recentAlerts.size > MAX_RECENT_ALERTS) {
		const oldestKey = recentAlerts.keys().next().value;
		if (oldestKey == null) break;
		recentAlerts.delete(oldestKey);
	}

	return false;
}

/** テスト用: 抑制状態を初期化する。 */
export function resetThrottleState(): void {
	recentAlerts.clear();
}
