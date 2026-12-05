/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, it } from 'vitest';
import { parseJSTDateTime } from '@tempura/frontend/utility/tempura-script/earthquake/datetime.js';
import {
	extractEarthquakeListEntries,
	isWolfxHeartbeat,
	isWolfxPong,
	normalizeWolfxEarthquakeData,
} from '@tempura/frontend/utility/tempura-script/earthquake/validation.js';

function makePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		type: 'jma_eew',
		Title: '緊急地震速報',
		CodeType: '通常',
		Issue: { Source: '気象庁', Status: '通常' },
		EventID: '20260101000000',
		Serial: 2,
		AnnouncedTime: '2026/01/01 12:00:00',
		OriginTime: '2026/01/01 11:59:55',
		Hypocenter: '千葉県東方沖',
		Latitude: 35.5,
		Longitude: 140.5,
		Magunitude: 5.8,
		Depth: 30,
		MaxIntensity: '5-',
		Accuracy: { Epicenter: '高精度', Depth: '高精度', Magnitude: '高精度' },
		WarnArea: [{
			Chiiki: '千葉県北西部',
			Shindo1: '5-',
			Shindo2: '4',
			Time: '2026/01/01 12:00:10',
			Type: '予報',
			Arrive: '未到達',
		}],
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

describe('earthquake/validation', () => {
	it('Wolfx payload を正規化し、Magunitude を Magnitude へ寄せる', () => {
		const data = normalizeWolfxEarthquakeData(makePayload());
		expect(data).not.toBeNull();
		expect(data?.Serial).toBe(2);
		expect(data?.Magnitude).toBe(5.8);
		expect(data?.WarnArea).toHaveLength(1);
		expect(data?.WarnArea[0].Arrive).toBe('未到達');
	});

	it('数値文字列を受け付けて数値へ正規化する', () => {
		const data = normalizeWolfxEarthquakeData(makePayload({ Serial: '3', Latitude: '35.1', Depth: '20' }));
		expect(data?.Serial).toBe(3);
		expect(data?.Latitude).toBe(35.1);
		expect(data?.Depth).toBe(20);
	});

	it('必須値が欠けた payload を落とす', () => {
		expect(normalizeWolfxEarthquakeData(makePayload({ EventID: '' }))).toBeNull();
		expect(normalizeWolfxEarthquakeData(makePayload({ Serial: 'bad' }))).toBeNull();
		expect(normalizeWolfxEarthquakeData(makePayload({ MaxIntensity: '' }))).toBeNull();
		expect(normalizeWolfxEarthquakeData(null)).toBeNull();
	});

	it('jma_eew 以外は null を返す', () => {
		expect(normalizeWolfxEarthquakeData(makePayload({ type: 'heartbeat' }))).toBeNull();
	});

	it('heartbeat と pong を判別する', () => {
		expect(isWolfxHeartbeat({ type: 'heartbeat', ver: 27 })).toBe(true);
		expect(isWolfxPong({ type: 'pong' })).toBe(true);
		expect(isWolfxHeartbeat({ type: 'jma_eew' })).toBe(false);
	});

	it('jma_eqlist の NoN を番号順に抽出し、不正要素を落とす', () => {
		const entry = {
			Title: '地震情報',
			EventID: 'event',
			time: '2026/01/01 12:00',
			time_full: '2026/01/01 12:00:00',
			location: '千葉県東方沖',
			magnitude: '5.8',
			shindo: '5弱',
			depth: '30km',
			latitude: '35.5',
			longitude: '140.5',
			info: '',
		};
		const entries = extractEarthquakeListEntries({ No2: entry, No1: entry, No3: { broken: true } });
		expect(entries).toHaveLength(2);
		expect(entries[0]).toEqual(entry);
	});

	it('従来形式の地震履歴項目を正規化して抽出する', () => {
		const entries = extractEarthquakeListEntries({
			No1: {
				location: '千葉県東方沖',
				time: '2026/01/01 12:00:00',
				magnitude: 5.8,
				shindo: 4,
				depth: '30km',
			},
		});
		expect(entries).toHaveLength(1);
		expect(entries[0].shindo).toBe('4');
		expect(entries[0].time_full).toBe('2026/01/01 12:00:00');
		expect(entries[0].EventID).toContain('legacy:');
	});

	it('タイムゾーンを持たない Wolfx 日時を JST として解釈する', () => {
		expect(parseJSTDateTime('2026/01/01 12:00:00').toISOString()).toBe('2026-01-01T03:00:00.000Z');
	});
});
