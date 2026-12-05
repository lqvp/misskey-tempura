/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { prefer } from '@/preferences.js';
import { consumeEarthquakeReport, resetEarthquakeEventState } from '@tempura/frontend/utility/tempura-script/earthquake/event-state.js';
import { resetThrottleState } from '@tempura/frontend/utility/tempura-script/earthquake/throttle.js';
import type { EarthquakeAlertData } from '@tempura/frontend/utility/tempura-script/earthquake/types.js';

function setPref(key: string, value: unknown): void {
	(prefer.s as unknown as Record<string, unknown>)[key] = value;
}

function makeReport(overrides: Partial<EarthquakeAlertData> = {}): EarthquakeAlertData {
	return {
		type: 'jma_eew',
		Title: '',
		CodeType: '',
		Issue: { Source: '', Status: '' },
		EventID: 'event-1',
		Serial: 1,
		AnnouncedTime: '2026/01/01 12:00:00',
		OriginTime: '2026/01/01 11:59:55',
		Hypocenter: '千葉県東方沖',
		Latitude: 35.5,
		Longitude: 140.5,
		Magnitude: 5.8,
		Depth: 30,
		MaxIntensity: '4',
		Accuracy: { Epicenter: '', Depth: '', Magnitude: '' },
		MaxIntChange: { String: '', Reason: '' },
		WarnArea: [],
		isSea: true,
		isTraining: false,
		isAssumption: false,
		isWarn: false,
		isFinal: false,
		isCancel: false,
		OriginalText: '',
		...overrides,
	};
}

describe('earthquake/event-state', () => {
	beforeEach(() => {
		resetEarthquakeEventState();
		resetThrottleState();
		setPref('earthquakeWarningIntensity', '3');
		setPref('enableEarthquakeWarningRegionFilter', false);
		setPref('earthquakeWarningRegionFilter', []);
		setPref('earthquakeWarningThrottleTime', 60);
		setPref('earthquakeWarningIgnoreTraining', true);
		setPref('earthquakeWarningReportFilterMode', 'any');
		setPref('earthquakeWarningReportNumber', null);
		setPref('earthquakeWarningFinalOnly', false);
	});

	it('最初の報は通知し、同じ Serial の再送は抑制する', () => {
		const now = Date.now();
		expect(consumeEarthquakeReport(makeReport(), now)).toEqual({ notify: true, reason: 'notify' });
		expect(consumeEarthquakeReport(makeReport(), now + 1000).reason).toBe('duplicate-report');
	});

	it('最初の報がしきい値未満でも、後続の強い報を通知できる', () => {
		const now = Date.now();
		expect(consumeEarthquakeReport(makeReport({ MaxIntensity: '2' }), now).reason).toBe('below-intensity-threshold');
		expect(consumeEarthquakeReport(makeReport({ Serial: 2, MaxIntensity: '5-' }), now + 1000)).toEqual({ notify: true, reason: 'notify' });
	});

	it('最終報フィルタでは途中報を状態だけ記録し、最終報を通知する', () => {
		const now = Date.now();
		setPref('earthquakeWarningReportFilterMode', 'final');
		expect(consumeEarthquakeReport(makeReport(), now).reason).toBe('report-filtered');
		expect(consumeEarthquakeReport(makeReport({ Serial: 3, isFinal: true }), now + 1000)).toEqual({ notify: true, reason: 'notify' });
	});

	it('any モードでは同じイベントの連続通知を抑制時間だけ畳み込む', () => {
		const now = Date.now();
		expect(consumeEarthquakeReport(makeReport(), now).notify).toBe(true);
		expect(consumeEarthquakeReport(makeReport({ Serial: 2 }), now + 1000).reason).toBe('throttled');
		expect(consumeEarthquakeReport(makeReport({ Serial: 3 }), now + 61_000).notify).toBe(true);
	});

	it('通知済みイベントのキャンセルは抑制時間中でも通知する', () => {
		const now = Date.now();
		expect(consumeEarthquakeReport(makeReport(), now).notify).toBe(true);
		expect(consumeEarthquakeReport(makeReport({ Serial: 2, isCancel: true }), now + 1000)).toEqual({ notify: true, reason: 'notify' });
	});

	it('未通知イベントのキャンセルは通知しない', () => {
		const now = Date.now();
		expect(consumeEarthquakeReport(makeReport({ MaxIntensity: '2' }), now).notify).toBe(false);
		expect(consumeEarthquakeReport(makeReport({ Serial: 2, isCancel: true }), now + 1000).reason).toBe('unnotified-cancellation');
	});

	it('第n報モードでは legacy finalOnly 設定に遮られない', () => {
		setPref('earthquakeWarningReportFilterMode', 'nth');
		setPref('earthquakeWarningReportNumber', '1');
		setPref('earthquakeWarningFinalOnly', true);
		expect(consumeEarthquakeReport(makeReport(), Date.now())).toEqual({ notify: true, reason: 'notify' });
	});

	it('any モードでは無効化された legacy finalOnly 設定に遮られない', () => {
		setPref('earthquakeWarningReportFilterMode', 'any');
		setPref('earthquakeWarningFinalOnly', true);
		expect(consumeEarthquakeReport(makeReport(), Date.now())).toEqual({ notify: true, reason: 'notify' });
	});

	it('both モードで finalOnly が有効なら途中の第n報を通知しない', () => {
		setPref('earthquakeWarningReportFilterMode', 'both');
		setPref('earthquakeWarningReportNumber', '1');
		setPref('earthquakeWarningFinalOnly', true);
		expect(consumeEarthquakeReport(makeReport(), Date.now()).reason).toBe('report-filtered');
	});

	it('最終報済みの通常報とキャンセル済みイベントの後続報は無視する', () => {
		const now = Date.now();
		expect(consumeEarthquakeReport(makeReport({ isFinal: true }), now).notify).toBe(true);
		expect(consumeEarthquakeReport(makeReport({ Serial: 2 }), now + 1000).reason).toBe('finished-event');

		resetEarthquakeEventState();
		resetThrottleState();
		expect(consumeEarthquakeReport(makeReport({ isCancel: true }), now).notify).toBe(false);
		expect(consumeEarthquakeReport(makeReport({ Serial: 2 }), now + 1000).reason).toBe('cancelled-event');
	});
});
