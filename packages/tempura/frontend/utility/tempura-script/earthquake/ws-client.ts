/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { showEarthquakeAlert } from '@tempura/frontend/utility/tempura-script/earthquake/alert.js';
import { initializeEarthquakeInfoBaseline, processWolfxEarthquakeInfoData } from '@tempura/frontend/utility/tempura-script/earthquake/earthquake-info.js';
import { addToConnectionLog } from '@tempura/frontend/utility/tempura-script/earthquake/logs.js';
import { isRecord } from '@tempura/frontend/utility/tempura-script/earthquake/shared.js';
import { initializeSpecialEqBaseline, processWolfxSpecialEqData } from '@tempura/frontend/utility/tempura-script/earthquake/special-eq.js';
import { processWolfxTsunamiData, validateWolfxTsunamiData } from '@tempura/frontend/utility/tempura-script/earthquake/tsunami.js';
import { normalizeWolfxEarthquakeData } from '@tempura/frontend/utility/tempura-script/earthquake/validation.js';
import { WolfxManagedSocket } from '@tempura/frontend/utility/tempura-script/earthquake/wolfx-socket.js';

const NON_JMA_FEEDS = ['sc_eew', 'fj_eew', 'cq_eew', 'cenc_eew', 'cenc_eqlist', 'cwa_eew'];

export { WolfxManagedSocket } from '@tempura/frontend/utility/tempura-script/earthquake/wolfx-socket.js';

/**
 * Wolfx aggregate WebSocket URL を組み立てる。
 * JMA feed は常時購読し、通知可否はクライアント側で判定する。
 * 設定変更のたびに接続を張り直すと EEW 受信に空白ができるため、ここでは海外 feed だけを除外する。
 */
export function buildWolfxAggregateUrl(): string {
	return `wss://ws-api.wolfx.jp/all_eew?exclude=${NON_JMA_FEEDS.join(',')}`;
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

let latestTsunamiPayload: unknown = null;

function handleAggregatePayload(raw: unknown): void {
	if (!isRecord(raw) || typeof raw.type !== 'string') return;

	switch (raw.type) {
		case 'jma_eew':
			handleEewPayload(raw);
			return;
		case 'jma_tsunami':
			if (!validateWolfxTsunamiData(raw)) {
				if (prefer.s.enableTsunamiWarning) {
					addToConnectionLog('error', new Date(), '[jma_tsunami] Invalid tsunami payload');
				}
				return;
			}
			latestTsunamiPayload = raw;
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

function closeAggregateSocket(): void {
	latestTsunamiPayload = null;
	socket.close();
}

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
		initializeEnabledBaselines();
		if (prefer.s.enableTsunamiWarning && latestTsunamiPayload != null) {
			processWolfxTsunamiData(latestTsunamiPayload);
		}
		socket.connect();
	} else {
		closeAggregateSocket();
	}
}

export function connectEarthquakeWarningWs(): void {
	syncEarthquakeWarningWs();
}

export function disconnectEarthquakeWarningWs(): void {
	closeAggregateSocket();
}
