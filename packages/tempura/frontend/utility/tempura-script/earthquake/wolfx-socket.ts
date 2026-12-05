/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { toast } from '@/os.js';
import { i18n } from '@/i18n.js';
import { addToConnectionLog, addToDataLog } from '@tempura/frontend/utility/tempura-script/earthquake/logs.js';
import { errorMessage, isRecord } from '@tempura/frontend/utility/tempura-script/earthquake/shared.js';
import { isWolfxHeartbeat, isWolfxPong } from '@tempura/frontend/utility/tempura-script/earthquake/validation.js';

const MAX_RECONNECT_ATTEMPTS = 5;
const RECONNECT_BASE_DELAY_MS = 5000;
const RECONNECT_MAX_DELAY_MS = 60_000;
const RECONNECT_COOLDOWN_MS = 60 * 60 * 1000;
const RECONNECT_NOTIFY_COOLDOWN_MS = 60_000;
const HEARTBEAT_INTERVAL_MS = 60_000;
const HEARTBEAT_TIMEOUT_MS = 120_000;
const HEARTBEAT_PROBE_TIMEOUT_MS = 10_000;

type WolfxSocketOptions = {
	label: string;
	url: () => string;
	isEnabled: () => boolean;
	handlePayload: (payload: unknown) => void;
	onOpen?: () => void;
};

function notify(message: string, duration = 3000): void {
	if (prefer.s.earthquakeWarningConnectionNotify) {
		toast(message, { duration });
	}
}

/** Wolfx 用 WebSocket。重複接続防止、指数バックオフ、heartbeat probe、古いソケットイベント無視をここへ閉じ込める。 */
export class WolfxManagedSocket {
	private socket: WebSocket | null = null;
	private reconnectTimeout: number | null = null;
	private heartbeatInterval: number | null = null;
	private heartbeatProbeTimeout: number | null = null;
	private heartbeatProbeRetried = false;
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
			this.bind(socket);
			this.startHeartbeatWatch();
		} catch (error) {
			console.error(`Failed to connect to ${this.options.label}:`, error);
			this.log('error', `Connection failed: ${errorMessage(error)}`);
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

	private bind(socket: WebSocket): void {
		socket.onopen = () => {
			if (this.socket === socket) this.handleOpen();
		};
		socket.onmessage = event => {
			if (this.socket === socket) this.handleMessage(event);
		};
		socket.onerror = () => {
			if (this.socket === socket) this.handleError(socket);
		};
		socket.onclose = event => {
			if (this.socket === socket) this.handleClose(event);
		};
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
		this.stopHeartbeatWatch();

		if (this.closedIntentionally) return;

		const closeDetail = event == null
			? ''
			: ` (code: ${event.code}${event.reason ? `, reason: ${event.reason}` : ''}, clean: ${event.wasClean})`;
		this.log('warning', `WebSocket connection closed${closeDetail}`);
		notify(`[${this.options.label}] ${i18n.ts._earthquakeWarning.connectionClosed}`);
		this.scheduleReconnect();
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
		if (this.heartbeatProbeTimeout != null || !this.send('ping')) return;

		this.log('info', `Probing WebSocket liveness after ${reason}`);
		this.heartbeatProbeTimeout = window.setTimeout(() => {
			this.heartbeatProbeTimeout = null;
			if (this.socket?.readyState !== WebSocket.OPEN) return;

			// OS sleep 復帰時は timeout と pong 配送の順序を保証できないため、
			// 最初の timeout では切断せず probe をもう一度だけ試す。
			if (!this.heartbeatProbeRetried) {
				this.heartbeatProbeRetried = true;
				this.log('info', 'Heartbeat probe unanswered; retrying probe');
				this.startHeartbeatProbe('unanswered probe');
				return;
			}

			this.heartbeatProbeRetried = false;
			this.log('warning', 'Heartbeat probe timed out; reconnecting');
			this.reconnectNow();
		}, HEARTBEAT_PROBE_TIMEOUT_MS);
	}

	private clearHeartbeatProbe(): void {
		if (this.heartbeatProbeTimeout != null) {
			window.clearTimeout(this.heartbeatProbeTimeout);
			this.heartbeatProbeTimeout = null;
		}
		this.heartbeatProbeRetried = false;
	}

	private clearReconnectTimeout(): void {
		if (this.reconnectTimeout != null) {
			window.clearTimeout(this.reconnectTimeout);
			this.reconnectTimeout = null;
		}
	}

	private scheduleReconnect(): void {
		if (!prefer.s.enableEarthquakeWarning || !this.options.isEnabled() || this.closedIntentionally || this.reconnectTimeout != null) return;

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
		const baseDelay = Math.min(RECONNECT_BASE_DELAY_MS * (2 ** (this.reconnectAttemptCount - 1)), RECONNECT_MAX_DELAY_MS);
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

	private log(type: 'info' | 'error' | 'warning', message: string): void {
		addToConnectionLog(type, new Date(), `[${this.options.label}] ${message}`);
	}
}
