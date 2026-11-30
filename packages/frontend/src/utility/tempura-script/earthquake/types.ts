/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * Wolfx `jma_eew` WebSocket API の正規化済みデータ。
 *
 * Wolfx は一部フィールドを省略することがあり、マグニチュードだけ
 * 歴史的な綴り `Magunitude` も併用されている。受信直後に
 * `validation.ts` でこの形へ正規化してから使う。
 */
export interface EarthquakeAlertData {
	type: 'jma_eew';
	Title: string;
	CodeType: string;
	Issue: {
		Source: string;
		Status: string;
	};
	EventID: string;
	Serial: number;
	AnnouncedTime: string;
	OriginTime: string;
	Hypocenter: string;
	Latitude: number;
	Longitude: number;
	/** 推奨フィールド。Wolfx 2026-11 時点では Magunitude と同じ値が入る。 */
	Magnitude?: number;
	/** Wolfx 互換フィールド。将来削除される可能性がある。 */
	Magunitude?: number;
	Depth: number;
	MaxIntensity: string;
	Accuracy: {
		Epicenter: string;
		Depth: string;
		Magnitude: string;
	};
	MaxIntChange: {
		String: string;
		Reason: string;
	};
	WarnArea: {
		Chiiki: string;
		Shindo1: string;
		Shindo2: string;
		Time: string;
		Type: string;
		Arrive: string;
	}[];
	isSea: boolean;
	isTraining: boolean;
	isAssumption: boolean;
	isWarn: boolean;
	isFinal: boolean;
	isCancel: boolean;
	OriginalText: string;
}

export interface WolfxHeartbeatData {
	type: 'heartbeat';
	ver?: number;
	id?: string;
	timestamp?: number | string;
}

/** Wolfx `jma_eqlist` の `No1`〜`No50` に入る確定済み地震情報。 */
export interface EarthquakeListEntry {
	Title: string;
	EventID: string;
	time: string;
	time_full: string;
	location: string;
	magnitude: string;
	shindo: string;
	depth: string;
	latitude: string;
	longitude: string;
	info: string;
}

/** 接続イベントログのエントリ */
export interface ConnectionLogEntry {
	type: 'info' | 'error' | 'warning';
	timestamp: Date;
	message: string;
}

/** 受信データログのエントリ */
export interface DataLogEntry {
	type: 'received' | 'processed' | 'error';
	timestamp: Date;
	data: unknown;
}
