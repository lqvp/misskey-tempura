/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prefer } from '@/preferences.js';

const { toastMock } = vi.hoisted(() => ({ toastMock: vi.fn() }));
vi.mock('@/os.js', () => ({
	toast: toastMock,
}));

import { buildWolfxAggregateUrl, connectEarthquakeWarningWs, disconnectEarthquakeWarningWs, syncEarthquakeWarningWs, WolfxManagedSocket } from '@tempura/frontend/utility/tempura-script/earthquake/ws-client.js';
import { clearAllLogs, getConnectionLogs } from '@tempura/frontend/utility/tempura-script/earthquake/logs.js';
import { resetTsunamiEventState } from '@tempura/frontend/utility/tempura-script/earthquake/tsunami.js';

class MockWebSocket {
	public static readonly CONNECTING = 0;
	public static readonly OPEN = 1;
	public static readonly CLOSING = 2;
	public static readonly CLOSED = 3;
	public static instances: MockWebSocket[] = [];

	public readyState = MockWebSocket.CONNECTING;
	public onopen: (() => void) | null = null;
	public onmessage: ((event: MessageEvent) => void) | null = null;
	public onerror: (() => void) | null = null;
	public onclose: ((event: CloseEvent) => void) | null = null;
	public readonly sent: string[] = [];

	public constructor(public readonly url: string) {
		MockWebSocket.instances.push(this);
	}

	public send(payload: string): void {
		this.sent.push(payload);
	}

	public close(): void {
		this.readyState = MockWebSocket.CLOSED;
	}

	public open(): void {
		this.readyState = MockWebSocket.OPEN;
		this.onopen?.();
	}

	public receive(payload: unknown): void {
		this.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent);
	}

	public closeFromServer(code: number, reason = '', wasClean = true): void {
		this.readyState = MockWebSocket.CLOSED;
		this.onclose?.({ code, reason, wasClean } as CloseEvent);
	}
}

function setPref(key: string, value: unknown): void {
	(prefer.s as unknown as Record<string, unknown>)[key] = value;
}

function createSocket(getUrl: () => string = () => 'wss://ws-api.wolfx.jp/all_eew'): WolfxManagedSocket {
	return new WolfxManagedSocket({
		label: 'test',
		url: getUrl,
		isEnabled: () => true,
		handlePayload: vi.fn(),
	});
}

describe('earthquake/ws-client', () => {
	beforeEach(() => {
		MockWebSocket.instances = [];
		vi.stubGlobal('WebSocket', MockWebSocket);
		vi.useFakeTimers();
		setPref('enableEarthquakeWarning', true);
		setPref('enableEarthquakeInfoNotification', false);
		setPref('enableSpecialEqNotification', false);
		setPref('earthquakeWarningLogLevel', 'detailed');
		clearAllLogs();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('aggregate URL は海外 feed だけを除外し、optional JMA feed 設定で変わらない', () => {
		setPref('enableTsunamiWarning', false);
		setPref('enableEarthquakeInfoNotification', false);
		setPref('enableSpecialEqNotification', false);
		const disabledUrl = new URL(buildWolfxAggregateUrl());
		const exclude = disabledUrl.searchParams.get('exclude')?.split(',') ?? [];

		expect(disabledUrl.pathname).toBe('/all_eew');
		for (const feed of ['sc_eew', 'fj_eew', 'cq_eew', 'cenc_eew', 'cenc_eqlist', 'cwa_eew']) {
			expect(exclude).toContain(feed);
		}
		for (const feed of ['jma_eew', 'jma_tsunami', 'jma_eqlist', 'jma_special_eq']) {
			expect(exclude).not.toContain(feed);
		}

		setPref('enableTsunamiWarning', true);
		setPref('enableEarthquakeInfoNotification', true);
		setPref('enableSpecialEqNotification', true);
		expect(buildWolfxAggregateUrl()).toBe(disabledUrl.toString());
	});

	it('heartbeat timeout 後は ping probe へ応答があれば再接続しない', () => {
		const managed = createSocket();
		managed.connect();
		const ws = MockWebSocket.instances[0];
		ws.open();
		ws.receive({ type: 'heartbeat' });
		expect(ws.sent).toEqual(['ping']);

		vi.advanceTimersByTime(181_000);
		expect(ws.sent).toEqual(['ping', 'ping']);
		ws.receive({ type: 'pong' });
		vi.advanceTimersByTime(20_000);

		expect(MockWebSocket.instances).toHaveLength(1);
		managed.close();
	});

	it('ping probe に応答がなければ再接続する', () => {
		const managed = createSocket();
		managed.connect();
		const ws = MockWebSocket.instances[0];
		ws.open();
		ws.receive({ type: 'heartbeat' });

		vi.advanceTimersByTime(191_000);
		expect(MockWebSocket.instances).toHaveLength(1);

		vi.advanceTimersByTime(10_000);
		expect(MockWebSocket.instances).toHaveLength(2);
		managed.close();
	});

	it('タブ復帰時は古い接続だけ probe し、pong があれば維持する', () => {
		const managed = createSocket();
		managed.connect();
		const ws = MockWebSocket.instances[0];
		ws.open();
		ws.receive({ type: 'heartbeat' });

		vi.advanceTimersByTime(60_000);
		managed.handlePossibleResume();
		expect(ws.sent).toHaveLength(1);

		vi.advanceTimersByTime(61_000);
		managed.handlePossibleResume();
		expect(ws.sent).toHaveLength(2);
		ws.receive({ type: 'pong' });
		vi.advanceTimersByTime(20_000);

		expect(MockWebSocket.instances).toHaveLength(1);
		managed.close();
	});

	it('無効な津波 payload で保留中の有効 payload を上書きしない', () => {
		setPref('enableTsunamiWarning', false);
		resetTsunamiEventState();
		toastMock.mockClear();
		connectEarthquakeWarningWs();
		const ws = MockWebSocket.instances[0];
		ws.open();

		ws.receive({
			type: 'jma_tsunami',
			status: 'active',
			trusted: true,
			validUntil: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
			report: {
				id: 'cached-report',
				product: 'VTSE41',
				time: new Date().toISOString(),
				title: '津波警報',
				status: 'issued',
				eventIds: ['cached-event'],
			},
			areas: [{ name: '北海道太平洋沿岸東部', level: 'warning', maxWave: { height: 3, text: '3m' } }],
		});
		ws.receive({ type: 'jma_tsunami', status: 'active', comments: { warning: 42 } });

		setPref('enableTsunamiWarning', true);
		syncEarthquakeWarningWs();

		expect(toastMock).toHaveBeenCalled();
		expect(String(toastMock.mock.calls[0][0])).toContain('津波警報');
		disconnectEarthquakeWarningWs();
	});

	it('津波通知有効時は無効 payload を接続ログに残す', () => {
		disconnectEarthquakeWarningWs();
		MockWebSocket.instances = [];
		clearAllLogs();
		setPref('enableTsunamiWarning', true);
		connectEarthquakeWarningWs();
		const ws = MockWebSocket.instances[0];
		ws.open();

		ws.receive({ type: 'jma_tsunami', status: 'active', comments: { warning: 42 } });

		expect(getConnectionLogs().some(entry => entry.type === 'error' && entry.message.includes('[jma_tsunami] Invalid tsunami payload'))).toBe(true);
		disconnectEarthquakeWarningWs();
	});

	it('購読 URL が変わったときは既存接続を張り直す', () => {
		let url = 'wss://ws-api.wolfx.jp/all_eew?exclude=jma_tsunami';
		const managed = createSocket(() => url);
		managed.connect();
		MockWebSocket.instances[0].open();

		url = 'wss://ws-api.wolfx.jp/all_eew?exclude=jma_eqlist';
		managed.connect();

		expect(MockWebSocket.instances).toHaveLength(2);
		expect(MockWebSocket.instances[1].url).toBe(url);
		managed.close();
	});

	it('close code と reason を接続ログへ残す', () => {
		const managed = createSocket();
		managed.connect();
		const ws = MockWebSocket.instances[0];
		ws.open();
		ws.closeFromServer(1006, 'abnormal closure', false);

		expect(getConnectionLogs().some(entry => entry.message.includes('code: 1006') && entry.message.includes('abnormal closure'))).toBe(true);
		managed.close();
	});
});
