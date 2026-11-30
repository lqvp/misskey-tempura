/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { toast } from '@/os.js';
import { i18n } from '@/i18n.js';
import { showEarthquakeAlert } from './alert.js';
import { addToConnectionLog, addToDataLog } from './logs.js';
import { isWolfxHeartbeat, isWolfxPong, normalizeWolfxEarthquakeData } from './validation.js';

const WOLFX_JMA_EEW_URL = 'wss://ws-api.wolfx.jp/jma_eew';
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

/**
 * Wolfx 用のブラウザ WebSocket クライアント。
 *
 * 接続の多重化防止、指数バックオフ、ハートビート監視、
 * 古いソケットからの遅延イベント無視をここに閉じ込める。
 */
class WolfxEewSocket {
	private socket: WebSocket | null = null;
	private reconnectTimeout: number | null = null;
	private heartbeatInterval: number | null = null;
	private reconnectAttemptCount = 0;
	private reconnectCooldownUntil = 0;
	private lastReconnectNotifyAt = 0;
	private lastMessageAt = 0;
	private closedIntentionally = false;

	public connect(): void {
		if (!prefer.s.enableEarthquakeWarning) return;
		this.closedIntentionally = false;

		if (this.socket != null && (
			this.socket.readyState === WebSocket.CONNECTING ||
			this.socket.readyState === WebSocket.OPEN
		)) {
			return;
		}

		try {
			addToConnectionLog('info', new Date(), 'Attempting to connect to earthquake warning service');
			const socket = new WebSocket(WOLFX_JMA_EEW_URL);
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
			console.error('Failed to connect to earthquake warning WebSocket:', error);
			addToConnectionLog('error', new Date(), `Connection failed: ${error instanceof Error ? error.message : String(error)}`);
			notify(i18n.ts._earthquakeWarning.connectionFailed, 5000);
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

	private handleOpen(): void {
		console.debug('Earthquake warning WebSocket connected');
		this.lastMessageAt = Date.now();
		this.clearReconnectTimeout();
		this.reconnectAttemptCount = 0;
		this.reconnectCooldownUntil = 0;
		this.lastReconnectNotifyAt = 0;
		addToConnectionLog('info', new Date(), 'WebSocket connection established');
		notify(i18n.ts._earthquakeWarning.connectionEstablished);
	}

	private handleMessage(event: MessageEvent): void {
		this.lastMessageAt = Date.now();

		if (typeof event.data !== 'string') {
			addToConnectionLog('warning', new Date(), 'Ignoring non-text WebSocket message');
			return;
		}

		let raw: unknown;
		try {
			raw = JSON.parse(event.data);
		} catch (error) {
			console.error('Failed to parse earthquake warning data:', error);
			addToConnectionLog('error', new Date(), 'Received malformed JSON from Wolfx');
			return;
		}

		if (isWolfxHeartbeat(raw)) {
			this.send('ping');
			return;
		}

		if (isWolfxPong(raw)) return;

		if ((prefer.s.earthquakeWarningLogLevel || 'none') === 'detailed') {
			addToDataLog('received', new Date(), raw);
		}

		const validationMessages: string[] = [];
		const data = normalizeWolfxEarthquakeData(raw, message => validationMessages.push(message));
		if (data == null) {
			if ((raw as { type?: unknown } | null)?.type === 'jma_eew') {
				addToConnectionLog('error', new Date(), `Invalid earthquake payload: ${validationMessages.join('; ')}`);
			}
			return;
		}

		showEarthquakeAlert(data);
	}

	private handleError(socket: WebSocket): void {
		console.error('Earthquake warning WebSocket error');
		addToConnectionLog('error', new Date(), 'WebSocket connection error');
		notify(i18n.ts._earthquakeWarning.connectionError, 5000);
		try {
			socket.close();
		} catch {
			this.handleClose();
		}
	}

	private handleClose(): void {
		console.debug('Earthquake warning WebSocket closed');
		this.socket = null;

		if (!this.closedIntentionally) {
			addToConnectionLog('warning', new Date(), 'WebSocket connection closed');
			notify(i18n.ts._earthquakeWarning.connectionClosed);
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

			addToConnectionLog('warning', new Date(), 'Heartbeat timeout; reconnecting');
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
		if (!prefer.s.enableEarthquakeWarning || this.closedIntentionally) return;
		if (this.reconnectTimeout != null) return;

		const now = Date.now();
		if (now < this.reconnectCooldownUntil) return;

		if (this.reconnectAttemptCount >= MAX_RECONNECT_ATTEMPTS) {
			this.reconnectCooldownUntil = now + RECONNECT_COOLDOWN_MS;
			this.reconnectAttemptCount = 0;
			addToConnectionLog('warning', new Date(), `Reconnect suspended for ${Math.round(RECONNECT_COOLDOWN_MS / 1000)}s after ${MAX_RECONNECT_ATTEMPTS} attempts`);
			notify(i18n.ts._earthquakeWarning.connectionFailed, 5000);
			return;
		}

		this.reconnectAttemptCount += 1;
		const baseDelay = Math.min(
			RECONNECT_BASE_DELAY_MS * (2 ** (this.reconnectAttemptCount - 1)),
			RECONNECT_MAX_DELAY_MS,
		);
		const delay = Math.round(baseDelay * (0.9 + Math.random() * 0.2));

		addToConnectionLog('info', new Date(), `Scheduling reconnect attempt ${this.reconnectAttemptCount}/${MAX_RECONNECT_ATTEMPTS} in ${delay}ms`);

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

let wolfxSocket: WolfxEewSocket | null = null;

/** 地震速報 WebSocket に接続する。 */
export function connectEarthquakeWarningWs(): void {
	wolfxSocket ??= new WolfxEewSocket();
	wolfxSocket.connect();
}

/** 地震速報 WebSocket を切断する。 */
export function disconnectEarthquakeWarningWs(): void {
	wolfxSocket?.close();
}
