/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { watch } from 'vue';
import { prefer } from '@/preferences.js';
import { formatAlertMessage } from '@tempura/frontend/utility/tempura-script/earthquake/alert-format.js';
import { deliverEarthquakeNotification } from '@tempura/frontend/utility/tempura-script/earthquake/delivery.js';
import { getIntensityThreshold, intensityOrder } from '@tempura/frontend/utility/tempura-script/earthquake/intensity.js';
import { addToDataLog, initializeLogs } from '@tempura/frontend/utility/tempura-script/earthquake/logs.js';
import { disconnectEarthquakeWarningWs, syncEarthquakeWarningWs } from '@tempura/frontend/utility/tempura-script/earthquake/ws-client.js';
import type { EarthquakeAlertData } from '@tempura/frontend/utility/tempura-script/earthquake/types.js';

let stopPreferenceWatch: (() => void) | null = null;

function createTestAlert(): EarthquakeAlertData {
	const threshold = getIntensityThreshold();
	const thresholdIndex = intensityOrder.indexOf(threshold);
	const now = new Date().toISOString();

	return {
		type: 'jma_eew',
		Title: '緊急地震速報（テスト）',
		CodeType: 'テスト',
		Issue: { Source: '気象庁', Status: 'テスト配信' },
		EventID: 'TEST12345',
		Serial: 1,
		AnnouncedTime: now,
		OriginTime: now,
		Hypocenter: 'テスト震源地',
		Latitude: 35.6895,
		Longitude: 139.6917,
		Magnitude: 6.5,
		Depth: 10,
		MaxIntensity: intensityOrder[Math.min(thresholdIndex + 1, intensityOrder.length - 1)] || '7',
		Accuracy: { Epicenter: 'テスト', Depth: 'テスト', Magnitude: 'テスト' },
		MaxIntChange: { String: '', Reason: '' },
		WarnArea: [{
			Chiiki: 'テスト地域',
			Shindo1: threshold,
			Shindo2: '1',
			Time: now,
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
}

/** テスト通知を表示する。実際のイベント状態には影響させない。 */
export function testEarthquakeAlert(): void {
	const data = createTestAlert();
	window.setTimeout(() => {
		if ((prefer.s.earthquakeWarningLogLevel || 'none') !== 'none') {
			addToDataLog('received', new Date(), { ...data, isTest: true });
		}

		deliverEarthquakeNotification(
			formatAlertMessage(data),
			{ toastPrefix: '[テスト] ', ttsPrefix: 'テスト、' },
		);
	}, 500);
}

function watchPreferences(): void {
	stopPreferenceWatch?.();
	stopPreferenceWatch = watch([
		prefer.r.enableEarthquakeWarning,
		prefer.r.enableTsunamiWarning,
		prefer.r.enableEarthquakeInfoNotification,
		prefer.r.enableSpecialEqNotification,
	], () => {
		syncEarthquakeWarningWs();
	});
}

/** ユーザー設定に応じて地震速報システムを初期化する。 */
export function initEarthquakeWarning(): void {
	initializeLogs();
	watchPreferences();
	syncEarthquakeWarningWs();
}

export type { ConnectionLogEntry, DataLogEntry, EarthquakeAlertData, EarthquakeListEntry } from '@tempura/frontend/utility/tempura-script/earthquake/types.js';
export { formatEarthquakeDepth, formatEarthquakeMagnitude, getEarthquakeMagnitude } from '@tempura/frontend/utility/tempura-script/earthquake/alert-format.js';
export { getIntensityThreshold, getShindoColor, shindoMap } from '@tempura/frontend/utility/tempura-script/earthquake/intensity.js';
export { clearAllLogs, getConnectionLogs, getDataLogs } from '@tempura/frontend/utility/tempura-script/earthquake/logs.js';
export { extractEarthquakeListEntries, normalizeWolfxEarthquakeData, validateEarthquakeListEntry } from '@tempura/frontend/utility/tempura-script/earthquake/validation.js';
export { connectEarthquakeWarningWs, disconnectEarthquakeWarningWs } from '@tempura/frontend/utility/tempura-script/earthquake/ws-client.js';
