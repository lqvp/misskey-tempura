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

function notify(message: string, duration = 3000): void {
	if (prefer.s.earthquakeWarningConnectionNotify) {
		toast(message, { duration });
	}
}

type WolfxSocketOptions = {
	label: string;
	url: string;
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
	private reconnectAttemptCount = 0;
	private reconnectCooldownUntil = 0;
	private lastReconnectNotifyAt = 0;
	private lastMessageAt = 0;
	private closedIntentionally = false;

	public constructor(private readonly options: WolfxSocketOptions) {}

	public isEnabled(): boolean {
		return this.options.isEnabled();
	}

	public connect(): void {
		if (!prefer.s.enableEarthquakeWarning || !this.options.isEnabled()) return;
		this.closedIntentionally = false;

		if (this.socket != null && (
			this.socket.readyState === WebSocket.CONNECTING ||
			this.socket.readyState === WebSocket.OPEN
		)) {
			return;
		}

		try {
			this.log('info', `Attempting to connect to ${this.options.label}`);
			const socket = new WebSocket(this.options.url);
			this.socket = socket;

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
			socket.onclose = () => {
				if (this.socket !== socket) return;
				this.handleClose();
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
			addToDataLog('received', new Date(), { source: this.options.label, payload: raw });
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

	private handleClose(): void {
		this.socket = null;

		if (!this.closedIntentionally) {
			this.log('warning', 'WebSocket connection closed');
			notify(`[${this.options.label}] ${i18n.ts._earthquakeWarning.connectionClosed}`);
			this.scheduleReconnect();
		}
	}

	private send(payload: string): void {
		if (this.socket?.readyState === WebSocket.OPEN) {
			this.socket.send(payload);
		}
	}

	private disposeSocket(): void {
		const socket = this.socket;
		this.socket = null;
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

			this.log('warning', 'Heartbeat timeout; reconnecting');
			this.reconnectNow();
		}, HEARTBEAT_INTERVAL_MS);
	}

	private stopHeartbeatWatch(): void {
		if (this.heartbeatInterval != null) {
			window.clearInterval(this.heartbeatInterval);
			this.heartbeatInterval = null;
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

const sockets: WolfxManagedSocket[] = [
	new WolfxManagedSocket({
		label: 'jma_eew',
		url: 'wss://ws-api.wolfx.jp/jma_eew',
		isEnabled: () => true,
		handlePayload: handleEewPayload,
	}),
	new WolfxManagedSocket({
		label: 'jma_tsunami',
		url: 'wss://ws-api.wolfx.jp/jma_tsunami',
		isEnabled: () => prefer.s.enableTsunamiWarning,
		handlePayload: processWolfxTsunamiData,
	}),
	new WolfxManagedSocket({
		label: 'jma_eqlist',
		url: 'wss://ws-api.wolfx.jp/jma_eqlist',
		isEnabled: () => prefer.s.enableEarthquakeInfoNotification,
		handlePayload: processWolfxEarthquakeInfoData,
		onOpen: initializeEarthquakeInfoBaseline,
	}),
	new WolfxManagedSocket({
		label: 'jma_special_eq',
		url: 'wss://ws-api.wolfx.jp/jma_special_eq',
		isEnabled: () => prefer.s.enableSpecialEqNotification,
		handlePayload: processWolfxSpecialEqData,
		onOpen: initializeSpecialEqBaseline,
	}),
];

/** 設定に合わせて地震・津波 WebSocket の購読状態を同期する。 */
export function syncEarthquakeWarningWs(): void {
	for (const socket of sockets) {
		if (prefer.s.enableEarthquakeWarning && socket.isEnabled()) {
			socket.connect();
		} else {
			socket.close();
		}
	}
}

/** 地震速報 WebSocket に接続する。 */
export function connectEarthquakeWarningWs(): void {
	syncEarthquakeWarningWs();
}

/** 地震速報 WebSocket を切断する。 */
export function disconnectEarthquakeWarningWs(): void {
	for (const socket of sockets) {
		socket.close();
	}
}
