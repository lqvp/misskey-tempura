/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { formatAlertMessage } from '@tempura/frontend/utility/tempura-script/earthquake/alert-format.js';
import { deliverEarthquakeNotification } from '@tempura/frontend/utility/tempura-script/earthquake/delivery.js';
import { consumeEarthquakeReport } from '@tempura/frontend/utility/tempura-script/earthquake/event-state.js';
import { addToDataLog } from '@tempura/frontend/utility/tempura-script/earthquake/logs.js';
import type { EarthquakeAlertData } from '@tempura/frontend/utility/tempura-script/earthquake/types.js';

function detailedLog(type: 'received' | 'processed' | 'error', data: unknown): void {
	if ((prefer.s.earthquakeWarningLogLevel || 'none') === 'detailed') {
		addToDataLog(type, new Date(), data);
	}
}

/** 検証済みの地震速報を通知条件に照らして表示する。 */
export function showEarthquakeAlert(data: EarthquakeAlertData): void {
	try {
		if (!prefer.s.enableEarthquakeWarning) return;

		const decision = consumeEarthquakeReport(data);
		detailedLog('processed', { decision, data });
		if (!decision.notify) return;

		deliverEarthquakeNotification(formatAlertMessage(data));
	} catch (error) {
		console.error('Error processing earthquake alert:', error);
		detailedLog('error', { error: String(error), data });
	}
}
