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

import { formatTsunamiMessage, processWolfxTsunamiData, resetTsunamiEventState, validateWolfxTsunamiData } from '@tempura/frontend/utility/tempura-script/earthquake/tsunami.js';
import type { WolfxTsunamiData } from '@tempura/frontend/utility/tempura-script/earthquake/types.js';

const NOW = Date.parse('2026-01-01T03:00:00.000Z');

function makeTsunami(overrides: Partial<WolfxTsunamiData> = {}): WolfxTsunamiData {
	return {
		type: 'jma_tsunami',
		status: 'active',
		trusted: true,
		validUntil: '2026-01-01T04:00:00.000Z',
		report: {
			id: 'report-1',
			product: 'VTSE41',
			time: '2026-01-01T02:55:00.000Z',
			issuedAt: '2026-01-01T02:55:30.000Z',
			title: '津波警報',
			status: 'issued',
			eventIds: ['event-1'],
		},
		areas: [{
			name: '北海道太平洋沿岸東部',
			level: 'warning',
			maxWave: { height: 3, text: '3m' },
		}],
		comments: { warning: '沿岸部から離れてください。' },
		...overrides,
	};
}

function setPref(key: string, value: unknown): void {
	(prefer.s as unknown as Record<string, unknown>)[key] = value;
}

describe('earthquake/tsunami', () => {
	beforeEach(() => {
		resetTsunamiEventState();
		deliverMock.mockClear();
		setPref('enableTsunamiForecastNotification', false);
		setPref('earthquakeWarningLogLevel', 'none');
	});

	it('津波 payload を検証する', () => {
		expect(validateWolfxTsunamiData(makeTsunami())).toBe(true);
		expect(validateWolfxTsunamiData({ ...makeTsunami(), type: 'other' })).toBe(false);
		expect(validateWolfxTsunamiData({ ...makeTsunami(), areas: [{ name: '地域' }] })).toBe(false);
		expect(validateWolfxTsunamiData({ ...makeTsunami(), comments: { warning: 42 } })).toBe(false);
		expect(validateWolfxTsunamiData({ ...makeTsunami(), comments: { forecast: 42 } })).toBe(false);
		expect(validateWolfxTsunamiData({ ...makeTsunami(), text: 42 })).toBe(false);
	});

	it('津波警報を地域と波高付きで整形する', () => {
		const message = formatTsunamiMessage(makeTsunami());
		expect(message).toContain('【津波警報】');
		expect(message).toContain('北海道太平洋沿岸東部（3m）');
		expect(message).toContain('発表時刻:');
	});

	it('通知済みイベントの取消は信頼期限がなくても通知する', () => {
		processWolfxTsunamiData(makeTsunami(), NOW);
		processWolfxTsunamiData(makeTsunami({
			status: 'unknown',
			trusted: false,
			validUntil: null,
			report: { ...makeTsunami().report, status: 'cancelled' },
			areas: [],
		}), NOW + 1000);
		expect(deliverMock).toHaveBeenCalledTimes(2);
		expect(deliverMock.mock.calls[1][0]).toContain('取消');
	});

	it('警報と予報の地域を分けて表示する', () => {
		const message = formatTsunamiMessage(makeTsunami({
			areas: [
				{ name: '警報地域', level: 'warning', maxWave: { text: '3m' } },
				{ name: '予報地域', level: 'forecast', maxWave: { text: '0.2m' } },
			],
		}));
		expect(message).toContain('津波警報: 警報地域');
		expect(message).toContain('津波予報: 予報地域');
	});

	it('信頼できる active 状態を一度だけ通知する', () => {
		const data = makeTsunami();
		processWolfxTsunamiData(data, NOW);
		processWolfxTsunamiData(data, NOW + 1000);
		expect(deliverMock).toHaveBeenCalledTimes(1);
		expect(deliverMock.mock.calls[0][0]).toContain('【津波警報】');
	});

	it('期限切れまたは未検証の状態は通知しない', () => {
		processWolfxTsunamiData(makeTsunami({ validUntil: '2026-01-01T02:00:00.000Z' }), NOW);
		processWolfxTsunamiData(makeTsunami({ trusted: false }), NOW);
		expect(deliverMock).not.toHaveBeenCalled();
	});

	it('津波予報は設定時だけ通知する', () => {
		const forecast = makeTsunami({
			status: 'forecast_only',
			areas: [{ name: '茨城県', level: 'forecast', maxWave: { height: 0.2, text: '０．２ｍ未満' } }],
		});
		processWolfxTsunamiData(forecast, NOW);
		expect(deliverMock).not.toHaveBeenCalled();

		resetTsunamiEventState();
		setPref('enableTsunamiForecastNotification', true);
		processWolfxTsunamiData(forecast, NOW);
		expect(deliverMock).toHaveBeenCalledTimes(1);
	});

	it('観測値だけの更新では再通知しない', () => {
		processWolfxTsunamiData(makeTsunami(), NOW);
		processWolfxTsunamiData(makeTsunami({ observations: [{ station: '観測点', firstWave: { condition: '到達' } }] }), NOW + 1000);
		expect(deliverMock).toHaveBeenCalledTimes(1);
	});

	it('report のない解除は通知済みの最新イベントに対応づける', () => {
		processWolfxTsunamiData(makeTsunami(), NOW);
		processWolfxTsunamiData(makeTsunami({ status: 'cleared', report: null, areas: [] }), NOW + 1000);
		expect(deliverMock).toHaveBeenCalledTimes(2);
		expect(deliverMock.mock.calls[1][0]).toContain('解除されました');
	});

	it('全地域 cleared なら status に関わらず解除として整形する', () => {
		const message = formatTsunamiMessage(makeTsunami({
			status: 'active',
			areas: [{ name: '北海道太平洋沿岸東部', level: 'cleared' }],
		}));
		expect(message).toContain('解除されました');
	});

	it('報告情報なしで同じ解除を再受信しても再通知しない', () => {
		processWolfxTsunamiData(makeTsunami(), NOW);
		processWolfxTsunamiData(makeTsunami({ status: 'cleared', areas: [] }), NOW + 1000);
		processWolfxTsunamiData(makeTsunami({ status: 'cleared', report: null, areas: [] }), NOW + 2000);
		expect(deliverMock).toHaveBeenCalledTimes(2);
	});

	it('全地域 cleared で status が active でも解除音を使う', () => {
		processWolfxTsunamiData(makeTsunami(), NOW);
		processWolfxTsunamiData(makeTsunami({
			status: 'active',
			areas: [{ name: '北海道太平洋沿岸東部', level: 'cleared' }],
		}), NOW + 1000);
		expect(deliverMock).toHaveBeenCalledTimes(2);
	});

	it('同一解除の再配信で追加された report id を後続取消の紐付けに使う', () => {
		processWolfxTsunamiData(makeTsunami(), NOW);
		processWolfxTsunamiData(makeTsunami({ status: 'cleared', report: null, areas: [] }), NOW + 1000);
		processWolfxTsunamiData(makeTsunami({
			status: 'cleared',
			report: { ...makeTsunami().report, id: 'report-2' },
			areas: [],
		}), NOW + 2000);
		processWolfxTsunamiData(makeTsunami({
			status: 'unknown',
			trusted: false,
			validUntil: null,
			report: { ...makeTsunami().report, id: 'report-2', eventIds: [], status: 'cancelled' },
			areas: [],
		}), NOW + 3000);
		expect(deliverMock).toHaveBeenCalledTimes(3);
		expect(deliverMock.mock.calls[2][0]).toContain('取消');
	});

	it('期限切れの更新で追加された report id は取消紐付けに使わない', () => {
		processWolfxTsunamiData(makeTsunami(), NOW);
		processWolfxTsunamiData(makeTsunami({
			status: 'cleared',
			validUntil: '2026-01-01T02:00:00.000Z',
			report: { ...makeTsunami().report, id: 'expired-report' },
			areas: [],
		}), NOW + 1000);
		processWolfxTsunamiData(makeTsunami({
			status: 'unknown',
			trusted: false,
			validUntil: null,
			report: { ...makeTsunami().report, id: 'expired-report', eventIds: [], status: 'cancelled' },
			areas: [],
		}), NOW + 2000);
		expect(deliverMock).toHaveBeenCalledTimes(1);
	});

	it('通知済みイベントの解除だけを通知する', () => {
		processWolfxTsunamiData(makeTsunami(), NOW);
		processWolfxTsunamiData(makeTsunami({ status: 'cleared', areas: [{ name: '北海道太平洋沿岸東部', level: 'cleared' }] }), NOW + 1000);
		expect(deliverMock).toHaveBeenCalledTimes(2);
		expect(deliverMock.mock.calls[1][0]).toContain('解除されました');

		resetTsunamiEventState();
		deliverMock.mockClear();
		processWolfxTsunamiData(makeTsunami({ status: 'cleared', areas: [{ name: '北海道太平洋沿岸東部', level: 'cleared' }] }), NOW);
		expect(deliverMock).not.toHaveBeenCalled();
	});
});
