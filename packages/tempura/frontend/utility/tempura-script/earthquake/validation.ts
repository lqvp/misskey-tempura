/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { asString, isRecord, toFiniteNumber } from '@tempura/frontend/utility/tempura-script/earthquake/shared.js';
import type { UnknownRecord } from '@tempura/frontend/utility/tempura-script/earthquake/shared.js';
import type { EarthquakeAlertData, EarthquakeListEntry, WolfxHeartbeatData } from '@tempura/frontend/utility/tempura-script/earthquake/types.js';

function asBoolean(value: unknown): boolean {
	return value === true;
}

function getMagnitude(record: UnknownRecord): number | undefined {
	for (const key of ['Magnitude', 'Magunitude', 'magnitude']) {
		const magnitude = toFiniteNumber(record[key]);
		if (magnitude != null) return magnitude;
	}
	return undefined;
}

function normalizeAccuracy(value: unknown): EarthquakeAlertData['Accuracy'] {
	const record = isRecord(value) ? value : {};
	return {
		Epicenter: asString(record.Epicenter),
		Depth: asString(record.Depth),
		Magnitude: asString(record.Magnitude),
	};
}

function normalizeMaxIntChange(value: unknown): EarthquakeAlertData['MaxIntChange'] {
	const record = isRecord(value) ? value : {};
	return {
		String: asString(record.String),
		Reason: asString(record.Reason),
	};
}

function normalizeWarnArea(value: unknown): EarthquakeAlertData['WarnArea'] {
	if (!Array.isArray(value)) return [];

	return value.flatMap(entry => {
		if (!isRecord(entry) || typeof entry.Chiiki !== 'string') return [];
		return [{
			Chiiki: entry.Chiiki,
			Shindo1: asString(entry.Shindo1),
			Shindo2: asString(entry.Shindo2),
			Time: asString(entry.Time),
			Type: asString(entry.Type),
			Arrive: typeof entry.Arrive === 'string' ? entry.Arrive : entry.Arrive === true ? '到達済' : '',
		}];
	});
}

function invalidEew(input: UnknownRecord): string | null {
	if (typeof input.EventID !== 'string' || input.EventID.length === 0) return '地震データに有効な EventID がありません';
	if (typeof input.AnnouncedTime !== 'string' || input.AnnouncedTime.length === 0) return '地震データに有効な AnnouncedTime がありません';
	if (typeof input.Hypocenter !== 'string') return '地震データの Hypocenter が文字列ではありません';
	if (typeof input.MaxIntensity !== 'string' || input.MaxIntensity.length === 0) return '地震データに有効な MaxIntensity がありません';

	const serial = toFiniteNumber(input.Serial);
	const latitude = toFiniteNumber(input.Latitude);
	const longitude = toFiniteNumber(input.Longitude);
	const depth = toFiniteNumber(input.Depth);
	if (serial == null || !Number.isInteger(serial) || latitude == null || longitude == null || depth == null) {
		return '地震データの数値フィールドが無効です';
	}
	return null;
}

/** Wolfx の `jma_eew` payload を検証し、後続処理が扱いやすい形へ正規化する。 */
export function normalizeWolfxEarthquakeData(
	input: unknown,
	log: (message: string) => void = () => {},
): EarthquakeAlertData | null {
	if (!isRecord(input)) {
		log('地震データがオブジェクトではありません');
		return null;
	}
	if (input.type !== 'jma_eew') return null;

	const invalidReason = invalidEew(input);
	if (invalidReason != null) {
		log(invalidReason);
		return null;
	}

	const serial = toFiniteNumber(input.Serial);
	const latitude = toFiniteNumber(input.Latitude);
	const longitude = toFiniteNumber(input.Longitude);
	const depth = toFiniteNumber(input.Depth);
	if (serial == null || latitude == null || longitude == null || depth == null) return null;

	const issue = isRecord(input.Issue) ? input.Issue : {};
	const magnitude = getMagnitude(input);

	return {
		type: 'jma_eew',
		Title: asString(input.Title),
		CodeType: asString(input.CodeType),
		Issue: {
			Source: asString(issue.Source),
			Status: asString(issue.Status),
		},
		EventID: input.EventID as string,
		Serial: serial,
		AnnouncedTime: input.AnnouncedTime as string,
		OriginTime: typeof input.OriginTime === 'string' && input.OriginTime.length > 0 ? input.OriginTime : input.AnnouncedTime as string,
		Hypocenter: input.Hypocenter as string,
		Latitude: latitude,
		Longitude: longitude,
		...(magnitude != null ? { Magnitude: magnitude } : {}),
		Depth: depth,
		MaxIntensity: input.MaxIntensity as string,
		Accuracy: normalizeAccuracy(input.Accuracy),
		MaxIntChange: normalizeMaxIntChange(input.MaxIntChange),
		WarnArea: normalizeWarnArea(input.WarnArea),
		isSea: asBoolean(input.isSea),
		isTraining: asBoolean(input.isTraining),
		isAssumption: asBoolean(input.isAssumption),
		isWarn: asBoolean(input.isWarn),
		isFinal: asBoolean(input.isFinal),
		isCancel: asBoolean(input.isCancel),
		OriginalText: asString(input.OriginalText),
	};
}

export function isWolfxHeartbeat(input: unknown): input is WolfxHeartbeatData {
	return isRecord(input) && input.type === 'heartbeat';
}

export function isWolfxPong(input: unknown): boolean {
	return isRecord(input) && input.type === 'pong';
}

export function validateEarthquakeListEntry(input: unknown): input is EarthquakeListEntry {
	if (!isRecord(input)) return false;
	return (
		typeof input.Title === 'string' &&
		typeof input.EventID === 'string' &&
		typeof input.time === 'string' &&
		typeof input.time_full === 'string' &&
		typeof input.location === 'string' &&
		typeof input.magnitude === 'string' &&
		typeof input.shindo === 'string' &&
		typeof input.depth === 'string' &&
		typeof input.latitude === 'string' &&
		typeof input.longitude === 'string' &&
		typeof input.info === 'string'
	);
}

function normalizeEarthquakeListEntry(input: unknown): EarthquakeListEntry | null {
	if (!isRecord(input)) return null;
	if (validateEarthquakeListEntry(input)) return input;
	if (typeof input.location !== 'string' || typeof input.time !== 'string') return null;
	if ((typeof input.shindo !== 'string' && typeof input.shindo !== 'number') ||
		(typeof input.magnitude !== 'string' && typeof input.magnitude !== 'number') ||
		(typeof input.depth !== 'string' && typeof input.depth !== 'number')) return null;

	const timeFull = typeof input.time_full === 'string' ? input.time_full : input.time;
	return {
		Title: asString(input.Title, '地震情報'),
		EventID: asString(input.EventID, `legacy:${timeFull}:${input.location}`),
		time: input.time,
		time_full: timeFull,
		location: input.location,
		magnitude: String(input.magnitude),
		shindo: String(input.shindo),
		...(typeof input.max_lpgm === 'string' ? { max_lpgm: input.max_lpgm } : {}),
		depth: String(input.depth),
		latitude: asString(input.latitude),
		longitude: asString(input.longitude),
		info: asString(input.info),
	};
}

/** `jma_eqlist` の `No1`〜`No50` から有効な地震情報だけを順序付きで取り出す。 */
export function extractEarthquakeListEntries(input: unknown): EarthquakeListEntry[] {
	if (!isRecord(input)) return [];

	return Object.keys(input)
		.filter(key => /^No\d+$/.test(key))
		.sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)))
		.map(key => normalizeEarthquakeListEntry(input[key]))
		.filter((entry): entry is EarthquakeListEntry => entry != null);
}
