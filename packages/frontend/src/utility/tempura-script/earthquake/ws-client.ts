/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { showEarthquakeAlert } from './alert.js';
import { initializeEarthquakeInfoBaseline, processWolfxEarthquakeInfoData } from './earthquake-info.js';
import { addToConnectionLog } from './logs.js';
import { isRecord } from './shared.js';
import { initializeSpecialEqBaseline, processWolfxSpecialEqData } from './special-eq.js';
import { processWolfxTsunamiData } from './tsunami.js';
import { normalizeWolfxEarthquakeData } from './validation.js';
import { WolfxManagedSocket } from './wolfx-socket.js';

const NON_JMA_FEEDS = ['sc_eew', 'fj_eew', 'cq_eew', 'cenc_eew', 'cenc_eqlist', 'cwa_eew'];

export { WolfxManagedSocket } from './wolfx-socket.js';

/** 必要な JMA feed だけを購読する Wolfx aggregate WebSocket URL を組み立てる。 */
export function buildWolfxAggregateUrl(enabled: {
	tsunami?: boolean;
	earthquakeInfo?: boolean;
	specialEq?: boolean;
} = {}): string {
	const tsunami = enabled.tsunami ?? prefer.s.enableTsunamiWarning;
	const earthquakeInfo = enabled.earthquakeInfo ?? prefer.s.enableEarthquakeInfoNotification;
	const specialEq = enabled.specialEq ?? prefer.s.enableSpecialEqNotification;
	const exclude = [...NON_JMA_FEEDS];

	if (!tsunami) exclude.push('jma_tsunami');
	if (!earthquakeInfo) exclude.push('jma_eqlist');
	if (!specialEq) exclude.push('jma_special_eq');

	return `wss://ws-api.wolfx.jp/all_eew?exclude=${exclude.join(',')}`;
}

function handleEewPayload(raw: unknown): void {
	const validationMessages: string[] = [];
	const data = normalizeWolfxEarthquakeData(raw, message => validationMessages.push(message));
	if (data == null) {
		if ((raw as { type?: unknown } | null)?.type === 'jma_eew') {
			addToConnectionLog('error', new Date(), `[jma_eew] Invalid earthquake payload: ${validationMessages.join('; ')}`);
		}
		return;
	}
	showEarthquakeAlert(data);
}

function handleAggregatePayload(raw: unknown): void {
	if (!isRecord(raw) || typeof raw.type !== 'string') return;

	switch (raw.type) {
		case 'jma_eew':
			handleEewPayload(raw);
			return;
		case 'jma_tsunami':
			if (prefer.s.enableTsunamiWarning) processWolfxTsunamiData(raw);
			return;
		case 'jma_eqlist':
			if (prefer.s.enableEarthquakeInfoNotification) processWolfxEarthquakeInfoData(raw);
			return;
		case 'jma_special_eq':
			if (prefer.s.enableSpecialEqNotification) processWolfxSpecialEqData(raw);
			return;
	}
}

function initializeEnabledBaselines(): void {
	if (prefer.s.enableEarthquakeInfoNotification) initializeEarthquakeInfoBaseline();
	if (prefer.s.enableSpecialEqNotification) initializeSpecialEqBaseline();
}

function createAggregateSocket(): WolfxManagedSocket {
	return new WolfxManagedSocket({
		label: 'all_eew',
		url: buildWolfxAggregateUrl,
		isEnabled: () => true,
		handlePayload: handleAggregatePayload,
		onOpen: initializeEnabledBaselines,
	});
}

const socket = createAggregateSocket();
let lifecycleListenersRegistered = false;

function registerLifecycleListeners(): void {
	if (lifecycleListenersRegistered) return;
	lifecycleListenersRegistered = true;

	window.document.addEventListener('visibilitychange', () => {
		if (window.document.visibilityState === 'visible') socket.handlePossibleResume();
	});
	window.addEventListener('focus', () => socket.handlePossibleResume());
	window.addEventListener('pageshow', () => socket.handlePossibleResume());
}

/** 設定に合わせて地震・津波 WebSocket の購読状態を同期する。 */
export function syncEarthquakeWarningWs(): void {
	if (prefer.s.enableEarthquakeWarning && socket.isEnabled()) {
		registerLifecycleListeners();
		socket.connect();
	} else {
		socket.close();
	}
}

export function connectEarthquakeWarningWs(): void {
	syncEarthquakeWarningWs();
}

export function disconnectEarthquakeWarningWs(): void {
	socket.close();
}
