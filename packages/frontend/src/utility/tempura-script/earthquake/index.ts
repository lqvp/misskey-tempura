/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { toast } from '@/os.js';
import { playEarthquakeSound } from '@/utility/sound.js';
import { formatAlertMessage } from './alert-format.js';
import { getIntensityThreshold, getSoundTypeForIntensity, intensityOrder } from './intensity.js';
import { addToDataLog, initializeLogs } from './logs.js';
import { speakAlert } from './tts.js';
import { connectEarthquakeWarningWs, disconnectEarthquakeWarningWs } from './ws-client.js';
import type { EarthquakeAlertData } from './types.js';

/** テスト通知を表示する。実際のイベント状態には影響させない。 */
export function testEarthquakeAlert(): void {
	const threshold = getIntensityThreshold();
	const thresholdIndex = intensityOrder.indexOf(threshold);
	const mockData: EarthquakeAlertData = {
		type: 'jma_eew',
		Title: '緊急地震速報（テスト）',
		CodeType: 'テスト',
		Issue: {
			Source: '気象庁',
			Status: 'テスト配信',
		},
		EventID: 'TEST12345',
		Serial: 1,
		AnnouncedTime: new Date().toISOString(),
		OriginTime: new Date().toISOString(),
		Hypocenter: 'テスト震源地',
		Latitude: 35.6895,
		Longitude: 139.6917,
		Magnitude: 6.5,
		Depth: 10,
		MaxIntensity: intensityOrder[Math.min(thresholdIndex + 1, intensityOrder.length - 1)] || '7',
		Accuracy: {
			Epicenter: 'テスト',
			Depth: 'テスト',
			Magnitude: 'テスト',
		},
		MaxIntChange: {
			String: '',
			Reason: '',
		},
		WarnArea: [{
			Chiiki: 'テスト地域',
			Shindo1: threshold,
			Shindo2: '1',
			Time: new Date().toISOString(),
			Type: '予報',
			Arrive: '',
		}],
		isSea: false,
		isTraining: true,
		isAssumption: false,
		isWarn: true,
		isFinal: false,
		isCancel: false,
		OriginalText: 'テスト配信用データ',
	};

	window.setTimeout(() => {
		const message = formatAlertMessage(mockData);
		const duration = prefer.s.earthquakeWarningToastDuration || 10000;

		if (prefer.s.earthquakeWarningSound) {
			const soundType = getSoundTypeForIntensity(mockData.MaxIntensity, mockData.isWarn, mockData.isCancel);
			playEarthquakeSound(soundType).catch(error => {
				console.error('Failed to play earthquake sound', error);
			});
		}

		const logLevel = prefer.s.earthquakeWarningLogLevel || 'none';
		if (logLevel === 'basic' || logLevel === 'detailed') {
			addToDataLog('received', new Date(), { ...mockData, isTest: true });
		}

		toast(`[テスト] ${message}`, { duration });

		if (prefer.s.enableEarthquakeWarningTts) {
			speakAlert(`テスト、${message}`);
		}
	}, 500);
}

/** ユーザー設定に応じて地震速報システムを初期化する。 */
export function initEarthquakeWarning(): void {
	initializeLogs();
	disconnectEarthquakeWarningWs();

	if (prefer.s.enableEarthquakeWarning) {
		connectEarthquakeWarningWs();
	}
}

export type { ConnectionLogEntry, DataLogEntry, EarthquakeAlertData, EarthquakeListEntry } from './types.js';
export { formatEarthquakeDepth, formatEarthquakeMagnitude, getEarthquakeMagnitude } from './alert-format.js';
export { getIntensityThreshold, getShindoColor, shindoMap } from './intensity.js';
export { clearAllLogs, getConnectionLogs, getDataLogs } from './logs.js';
export { extractEarthquakeListEntries, normalizeWolfxEarthquakeData, validateEarthquakeListEntry } from './validation.js';
export { connectEarthquakeWarningWs, disconnectEarthquakeWarningWs } from './ws-client.js';
