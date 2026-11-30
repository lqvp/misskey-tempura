/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { toast } from '@/os.js';
import { playEarthquakeSound } from '@/utility/sound.js';
import { formatAlertMessage } from './alert-format.js';
import { consumeEarthquakeReport } from './event-state.js';
import { getSoundTypeForIntensity } from './intensity.js';
import { addToDataLog } from './logs.js';
import { speakAlert } from './tts.js';
import type { EarthquakeAlertData } from './types.js';

function logData(type: 'received' | 'processed' | 'error', data: unknown): void {
	if ((prefer.s.earthquakeWarningLogLevel || 'none') === 'detailed') {
		addToDataLog(type, new Date(), data);
	}
}

/** 検証済みの地震速報を通知条件に照らして表示する。 */
export function showEarthquakeAlert(data: EarthquakeAlertData): void {
	try {
		if (!prefer.s.enableEarthquakeWarning) return;

		const decision = consumeEarthquakeReport(data);
		logData('processed', { decision, data });
		if (!decision.notify) return;

		const message = formatAlertMessage(data);
		const duration = prefer.s.earthquakeWarningToastDuration || 10000;

		if (prefer.s.earthquakeWarningSound) {
			try {
				const soundType = getSoundTypeForIntensity(data.MaxIntensity, data.isWarn, data.isCancel);
				playEarthquakeSound(soundType).catch(error => {
					console.error('Failed to play earthquake sound', error);
				});
			} catch (error) {
				console.error('Error determining sound type:', error);
			}
		}

		toast(message, { duration });

		if (prefer.s.enableEarthquakeWarningTts) {
			speakAlert(message);
		}
	} catch (error) {
		console.error('Error processing earthquake alert:', error);
		logData('error', { error: String(error), data });
	}
}
