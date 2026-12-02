/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { toast } from '@/os.js';
import { i18n } from '@/i18n.js';
import { showEarthquakeAlert } from './alert.js';
import { initializeEarthquakeInfoBaseline, processWolfxEarthquakeInfoData } from './earthquake-info.js';
import { addToConnectionLog, addToDataLog } from './logs.js';
import { initializeSpecialEqBaseline, processWolfxSpecialEqData } from './special-eq.js';
import { processWolfxTsunamiData } from './tsunami.js';
import { isWolfxHeartbeat, isWolfxPong, normalizeWolfxEarthquakeData } from './validation.js';

const MAX_RECONNECT_ATTEMPTS = 5;
const RECONNECT_BASE_DELAY_MS = 5000;
const RECONNECT_MAX_DELAY_MS = 60_000;
const RECONNECT_COOLDOWN_MS = 60 * 60 * 1000;
const RECONNECT_NOTIFY_COOLDOWN_MS = 60_000;
const HEARTBEAT_INTERVAL_MS = 60_000;
const HEARTBEAT_TIMEOUT_MS = 120_000;
const HEARTBEAT_PROBE_TIMEOUT_MS = 10_000;

const NON_JMA_FEEDS = ['sc_eew', 'fj_eew', 'cq_eew', 'cenc_eew', 'cenc_eqlist', 'cwa_eew'];

function notify(message: string, duration = 3000): void {
	if (prefer.s.earthquakeWarningConnectionNotify) {
		toast(message, { duration });
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value != null && typeof value === 'object' && !Array.isArray(value);
}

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

type WolfxSocketOptions = {
	label: string;
	url: () => string;
	isEnabled: () => boolean;
	handlePayload: (payload: unknown) => void;
	onOpen?: () => void;
};

/**
 * Wolfx 用のブラウザ WebSocket クライアント。
 * 接続の多重化防止、指数バックオフ、ハートビート監視、
 * 古いソケットからの遅延イベント無視をここに閉じ込める。
 */
export class WolfxManagedSocket {
	private socket: WebSocket | null = null;
	private reconnectTimeout: number | null = null;
	private heartbeatInterval: number | null = null;
	private heartbeatProbeTimeout: number | null = null;
	private reconnectAttemptCount = 0;
	private reconnectCooldownUntil = 0;
	private lastReconnectNotifyAt = 0;
	private lastMessageAt = 0;
	private closedIntentionally = false;
	private activeUrl: string | null = null;

	public constructor(private readonly options: WolfxSocketOptions) {}

	public isEnabled(): boolean {
		return this.options.isEnabled();
	}

	public connect(): void {
		if (!prefer.s.enableEarthquakeWarning || !this.options.isEnabled()) return;
		this.closedIntentionally = false;

		const nextUrl = this.options.url();
		if (this.socket != null && (
			this.socket.readyState === WebSocket.CONNECTING ||
			this.socket.readyState === WebSocket.OPEN
		)) {
			if (this.activeUrl === nextUrl) return;
			this.reconnectNow();
			return;
		}

		try {
			this.log('info', `Attempting to connect to ${this.options.label}`);
			const socket = new WebSocket(nextUrl);
			this.socket = socket;
			this.activeUrl = nextUrl;

			socket.onopen = () => {
				if (this.socket !== socket) return;
				this.handleOpen();
			};
			socket.onmessage = (event) => {
				if (this.socket !== socket) return;
				this.handleMessage(event);
			};
			socket.onerror = () => {
				if (this.socket !== socket) return;
				this.handleError(socket);
			};
			socket.onclose = (event) => {
				if (this.socket !== socket) return;
				this.handleClose(event);
			};

			this.startHeartbeatWatch();
		} catch (error) {
			console.error(`Failed to connect to ${this.options.label}:`, error);
			this.log('error', `Connection failed: ${error instanceof Error ? error.message : String(error)}`);
			notify(`[${this.options.label}] ${i18n.ts._earthquakeWarning.connectionFailed}`, 5000);
			this.scheduleReconnect();
		}
	}

	public close(): void {
		this.closedIntentionally = true;
		this.clearReconnectTimeout();
		this.stopHeartbeatWatch();
		this.reconnectAttemptCount = 0;
		this.reconnectCooldownUntil = 0;
		this.lastReconnectNotifyAt = 0;
		this.disposeSocket();
	}

	/** タブ復帰後は wall clock だけで切断せず、ping/pong で接続確認をやり直す。 */
	public handlePossibleResume(): void {
		if (this.socket?.readyState !== WebSocket.OPEN) return;
		if (Date.now() - this.lastMessageAt <= HEARTBEAT_TIMEOUT_MS) return;

		this.lastMessageAt = Date.now();
		this.clearHeartbeatProbe();
		this.startHeartbeatProbe('tab resume');
	}

	private log(type: 'info' | 'error' | 'warning', message: string): void {
		addToConnectionLog(type, new Date(), `[${this.options.label}] ${message}`);
	}

	private handleOpen(): void {
		this.lastMessageAt = Date.now();
		this.clearReconnectTimeout();
		this.reconnectAttemptCount = 0;
		this.reconnectCooldownUntil = 0;
		this.lastReconnectNotifyAt = 0;
		this.log('info', 'WebSocket connection established');
		notify(`[${this.options.label}] ${i18n.ts._earthquakeWarning.connectionEstablished}`);
		this.options.onOpen?.();
	}

	private handleMessage(event: MessageEvent): void {
		this.lastMessageAt = Date.now();
		this.clearHeartbeatProbe();

		if (typeof event.data !== 'string') {
			this.log('warning', 'Ignoring non-text WebSocket message');
			return;
		}

		let raw: unknown;
		try {
			raw = JSON.parse(event.data);
		} catch (error) {
			console.error(`Failed to parse ${this.options.label} data:`, error);
			this.log('error', 'Received malformed JSON from Wolfx');
			return;
		}

		if (isWolfxHeartbeat(raw)) {
			this.send('ping');
			return;
		}

		if (isWolfxPong(raw)) return;

		if ((prefer.s.earthquakeWarningLogLevel || 'none') === 'detailed') {
			const source = isRecord(raw) && typeof raw.type === 'string' ? raw.type : this.options.label;
			addToDataLog('received', new Date(), { source, payload: raw });
		}

		this.options.handlePayload(raw);
	}

	private handleError(socket: WebSocket): void {
		console.error(`${this.options.label} WebSocket error`);
		this.log('error', 'WebSocket connection error');
		notify(`[${this.options.label}] ${i18n.ts._earthquakeWarning.connectionError}`, 5000);
		try {
			socket.close();
		} catch {
			this.handleClose();
		}
	}

	private handleClose(event?: CloseEvent): void {
		this.socket = null;
		this.activeUrl = null;
		this.clearHeartbeatProbe();

		if (!this.closedIntentionally) {
			const closeDetail = event == null
				? ''
				: ` (code: ${event.code}${event.reason ? `, reason: ${event.reason}` : ''}, clean: ${event.wasClean})`;
			this.log('warning', `WebSocket connection closed${closeDetail}`);
			notify(`[${this.options.label}] ${i18n.ts._earthquakeWarning.connectionClosed}`);
			this.scheduleReconnect();
		}
	}

	private send(payload: string): boolean {
		if (this.socket?.readyState !== WebSocket.OPEN) return false;
		this.socket.send(payload);
		return true;
	}

	private disposeSocket(): void {
		const socket = this.socket;
		this.socket = null;
		this.activeUrl = null;
		if (!socket) return;

		socket.onopen = null;
		socket.onmessage = null;
		socket.onerror = null;
		socket.onclose = null;
		try {
			socket.close();
		} catch {
			// すでに閉じている場合は無視する
		}
	}

	private reconnectNow(): void {
		this.disposeSocket();
		this.connect();
	}

	private startHeartbeatWatch(): void {
		this.stopHeartbeatWatch();
		this.lastMessageAt = Date.now();
		this.heartbeatInterval = window.setInterval(() => {
			if (this.socket?.readyState !== WebSocket.OPEN) return;
			if (Date.now() - this.lastMessageAt <= HEARTBEAT_TIMEOUT_MS) return;

			this.startHeartbeatProbe('heartbeat timeout');
		}, HEARTBEAT_INTERVAL_MS);
	}

	private stopHeartbeatWatch(): void {
		if (this.heartbeatInterval != null) {
			window.clearInterval(this.heartbeatInterval);
			this.heartbeatInterval = null;
		}
		this.clearHeartbeatProbe();
	}

	private startHeartbeatProbe(reason: string): void {
		if (this.heartbeatProbeTimeout != null) return;
		if (!this.send('ping')) return;

		this.log('info', `Probing WebSocket liveness after ${reason}`);
		this.heartbeatProbeTimeout = window.setTimeout(() => {
			this.heartbeatProbeTimeout = null;
			if (this.socket?.readyState !== WebSocket.OPEN) return;

			this.log('warning', 'Heartbeat probe timed out; reconnecting');
			this.reconnectNow();
		}, HEARTBEAT_PROBE_TIMEOUT_MS);
	}

	private clearHeartbeatProbe(): void {
		if (this.heartbeatProbeTimeout != null) {
			window.clearTimeout(this.heartbeatProbeTimeout);
			this.heartbeatProbeTimeout = null;
		}
	}

	private clearReconnectTimeout(): void {
		if (this.reconnectTimeout != null) {
			window.clearTimeout(this.reconnectTimeout);
			this.reconnectTimeout = null;
		}
	}

	private scheduleReconnect(): void {
		if (!prefer.s.enableEarthquakeWarning || !this.options.isEnabled() || this.closedIntentionally) return;
		if (this.reconnectTimeout != null) return;

		const now = Date.now();
		if (now < this.reconnectCooldownUntil) return;

		if (this.reconnectAttemptCount >= MAX_RECONNECT_ATTEMPTS) {
			this.reconnectCooldownUntil = now + RECONNECT_COOLDOWN_MS;
			this.reconnectAttemptCount = 0;
			this.log('warning', `Reconnect suspended for ${Math.round(RECONNECT_COOLDOWN_MS / 1000)}s after ${MAX_RECONNECT_ATTEMPTS} attempts`);
			notify(`[${this.options.label}] ${i18n.ts._earthquakeWarning.connectionFailed}`, 5000);
			this.reconnectTimeout = window.setTimeout(() => {
				this.reconnectTimeout = null;
				this.connect();
			}, RECONNECT_COOLDOWN_MS);
			return;
		}

		this.reconnectAttemptCount += 1;
		const baseDelay = Math.min(
			RECONNECT_BASE_DELAY_MS * (2 ** (this.reconnectAttemptCount - 1)),
			RECONNECT_MAX_DELAY_MS,
		);
		const delay = Math.round(baseDelay * (0.9 + Math.random() * 0.2));

		this.log('info', `Scheduling reconnect attempt ${this.reconnectAttemptCount}/${MAX_RECONNECT_ATTEMPTS} in ${delay}ms`);

		this.reconnectTimeout = window.setTimeout(() => {
			this.reconnectTimeout = null;
			this.connect();
		}, delay);

		if (now - this.lastReconnectNotifyAt >= RECONNECT_NOTIFY_COOLDOWN_MS) {
			this.lastReconnectNotifyAt = now;
			notify(i18n.ts._earthquakeWarning.reconnecting);
		}
	}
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

const socket = new WolfxManagedSocket({
	label: 'all_eew',
	url: buildWolfxAggregateUrl,
	isEnabled: () => true,
	handlePayload: handleAggregatePayload,
	onOpen: initializeEnabledBaselines,
});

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

/** 地震速報 WebSocket に接続する。 */
export function connectEarthquakeWarningWs(): void {
	syncEarthquakeWarningWs();
}

/** 地震速報 WebSocket を切断する。 */
export function disconnectEarthquakeWarningWs(): void {
	socket.close();
}
