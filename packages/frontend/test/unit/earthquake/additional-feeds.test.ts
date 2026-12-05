/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prefer } from '@/preferences.js';

const { deliverMock } = vi.hoisted(() => ({ deliverMock: vi.fn() }));
vi.mock('@tempura/frontend/utility/tempura-script/earthquake/delivery.js', () => ({
	deliverEarthquakeNotification: deliverMock,
}));

import { formatEarthquakeInfoMessage, processWolfxEarthquakeInfoData, resetEarthquakeInfoState } from '@tempura/frontend/utility/tempura-script/earthquake/earthquake-info.js';
import { formatSpecialEqMessage, initializeSpecialEqBaseline, processWolfxSpecialEqData, resetSpecialEqState } from '@tempura/frontend/utility/tempura-script/earthquake/special-eq.js';
import { getConnectionLogs } from '@tempura/frontend/utility/tempura-script/earthquake/logs.js';
import type { EarthquakeListEntry } from '@tempura/frontend/utility/tempura-script/earthquake/types.js';

function setPref(key: string, value: unknown): void {
	(prefer.s as unknown as Record<string, unknown>)[key] = value;
}

function entry(overrides: Partial<EarthquakeListEntry> = {}): EarthquakeListEntry {
	return {
		Title: '震源・震度に関する情報',
		EventID: 'event-1',
		time: '12:00:00',
		time_full: '2026/01/01 12:00:00',
		location: '千葉県東方沖',
		magnitude: '5.8',
		shindo: '4',
		depth: '30km',
		latitude: '35.5',
		longitude: '140.5',
		info: 'この地震による津波の心配はありません。',
		...overrides,
	};
}

describe('earthquake/earthquake-info', () => {
	beforeEach(() => {
		resetEarthquakeInfoState();
		deliverMock.mockClear();
		setPref('earthquakeWarningIntensity', '3');
		setPref('earthquakeWarningLogLevel', 'none');
	});

	it('初回は baseline にし、新しい確定地震情報だけ通知する', () => {
		processWolfxEarthquakeInfoData({ type: 'jma_eqlist', No1: entry() });
		expect(deliverMock).not.toHaveBeenCalled();

		processWolfxEarthquakeInfoData({ type: 'jma_eqlist', No1: entry({ EventID: 'event-2', location: '茨城県沖' }), No2: entry() });
		expect(deliverMock).toHaveBeenCalledTimes(1);
		expect(deliverMock.mock.calls[0][0]).toContain('茨城県沖');
	});

	it('既存イベントの更新を通知し、同一内容は無視する', () => {
		processWolfxEarthquakeInfoData({ type: 'jma_eqlist', No1: entry() });
		processWolfxEarthquakeInfoData({ type: 'jma_eqlist', No1: entry({ magnitude: '6.0' }) });
		processWolfxEarthquakeInfoData({ type: 'jma_eqlist', No1: entry({ magnitude: '6.0' }) });
		expect(deliverMock).toHaveBeenCalledTimes(1);
	});

	it('確定地震情報を整形する', () => {
		const message = formatEarthquakeInfoMessage(entry({ max_lpgm: '2' }));
		expect(message).toContain('【地震情報】');
		expect(message).toContain('最大長周期地震動階級: 2');
	});
});

describe('earthquake/special-eq', () => {
	beforeEach(() => {
		resetSpecialEqState();
		deliverMock.mockClear();
		setPref('earthquakeWarningLogLevel', 'none');
	});

	function report(overrides: Record<string, unknown> = {}): Record<string, unknown> {
		return {
			id: 'VYSE50/1',
			product: 'VYSE50',
			time: '2026/01/01 12:00:00',
			status: '発表',
			kind: '巨大地震注意',
			text: '南海トラフ沿いで異常な現象が観測されました。',
			notice: '今後の情報に注意してください。',
			...overrides,
		};
	}

	it('初回は baseline にし、重要な新規レポートを通知する', () => {
		processWolfxSpecialEqData({ type: 'jma_special_eq', reports: [] });
		expect(deliverMock).not.toHaveBeenCalled();

		processWolfxSpecialEqData({ type: 'jma_special_eq', reports: [report()] });
		expect(deliverMock).toHaveBeenCalledTimes(1);
		expect(deliverMock.mock.calls[0][0]).toContain('南海トラフ地震臨時情報');
	});

	it('type のない REST snapshot を baseline として受け入れる', async () => {
		setPref('earthquakeWarningLogLevel', 'detailed');
		const originalFetch = window.fetch;
		window.fetch = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({ reports: [report()], appendices: [], md5: '' }),
		}) as unknown as typeof window.fetch;

		try {
			initializeSpecialEqBaseline();
			await vi.waitFor(() => {
				expect(getConnectionLogs().some(entry => entry.message.includes('[jma_special_eq] Initialized baseline with 1 reports'))).toBe(true);
			});
		} finally {
			window.fetch = originalFetch;
		}
	});

	it('baseline 読み込み中に届いた最新 payload を初期化後へ適用する', async () => {
		let resolveJson!: (value: unknown) => void;
		const jsonPromise = new Promise<unknown>(resolve => {
			resolveJson = resolve;
		});
		const originalFetch = window.fetch;
		window.fetch = vi.fn().mockResolvedValue({
			ok: true,
			json: () => jsonPromise,
		}) as unknown as typeof window.fetch;

		try {
			initializeSpecialEqBaseline();
			processWolfxSpecialEqData({ type: 'jma_special_eq', reports: [report()] });
			expect(deliverMock).not.toHaveBeenCalled();

			await vi.waitFor(() => {
				expect(resolveJson).toBeDefined();
			});
			resolveJson({ reports: [], appendices: [], md5: '' });

			await vi.waitFor(() => {
				expect(deliverMock).toHaveBeenCalledTimes(1);
			});
		} finally {
			window.fetch = originalFetch;
		}
	});

	it('対象外製品は追跡だけして通知しない', () => {
		processWolfxSpecialEqData({ type: 'jma_special_eq', reports: [] });
		processWolfxSpecialEqData({ type: 'jma_special_eq', reports: [report({ product: 'VYSE52' })] });
		expect(deliverMock).not.toHaveBeenCalled();
	});

	it('id のない同一製品の複数レポートを区別する', () => {
		processWolfxSpecialEqData({ type: 'jma_special_eq', reports: [] });
		const data = {
			type: 'jma_special_eq',
			reports: [
				report({ id: undefined, kind: '巨大地震注意' }),
				report({ id: undefined, kind: '巨大地震警戒' }),
			],
		};
		processWolfxSpecialEqData(data);
		processWolfxSpecialEqData(data);
		expect(deliverMock).toHaveBeenCalledTimes(2);
	});

	it('id と本文だけが異なる同時刻レポートを再配信しても再通知しない', () => {
		processWolfxSpecialEqData({ type: 'jma_special_eq', reports: [] });
		const data = {
			type: 'jma_special_eq',
			reports: [
				report({ id: undefined, text: '本文1' }),
				report({ id: undefined, text: '本文2' }),
			],
		};
		processWolfxSpecialEqData(data);
		processWolfxSpecialEqData(data);
		expect(deliverMock).toHaveBeenCalledTimes(2);
	});

	it('id のないレポートが新着追加で後ろへずれても再通知しない', () => {
		processWolfxSpecialEqData({ type: 'jma_special_eq', reports: [] });
		const existing = report({ id: undefined, kind: '巨大地震注意' });
		processWolfxSpecialEqData({ type: 'jma_special_eq', reports: [existing] });
		processWolfxSpecialEqData({
			type: 'jma_special_eq',
			reports: [report({ id: undefined, kind: '巨大地震警戒' }), existing],
		});
		expect(deliverMock).toHaveBeenCalledTimes(2);
	});

	it('同一レポートは再通知しない', () => {
		processWolfxSpecialEqData({ type: 'jma_special_eq', reports: [] });
		const data = { type: 'jma_special_eq', reports: [report()] };
		processWolfxSpecialEqData(data);
		processWolfxSpecialEqData(data);
		expect(deliverMock).toHaveBeenCalledTimes(1);
	});

	it('特別地震情報を整形する', () => {
		const message = formatSpecialEqMessage(report({ product: 'VYSE60', kind: undefined }));
		expect(message).toContain('北海道・三陸沖後発地震注意情報');
	});
});
