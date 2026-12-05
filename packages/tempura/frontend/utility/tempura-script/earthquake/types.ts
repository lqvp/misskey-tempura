/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/** Wolfx aggregate WebSocket で扱う日本向け feed。 */
export type WolfxJmaFeedType = 'jma_eew' | 'jma_tsunami' | 'jma_eqlist' | 'jma_special_eq';
export type WolfxControlType = 'heartbeat' | 'pong';
export type WolfxPayloadType = WolfxJmaFeedType | WolfxControlType;

/** Wolfx `jma_eew` WebSocket API の正規化済みデータ。 */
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
	max_lpgm?: string;
	depth: string;
	latitude: string;
	longitude: string;
	info: string;
}

export interface WolfxTsunamiWave {
	time?: string | null;
	height?: number | null;
	text?: string;
	condition?: string;
	heightCondition?: string;
	revise?: string;
}

export interface WolfxTsunamiArea {
	code?: string;
	name: string;
	level: string;
	kind?: string;
	previousKind?: string;
	firstWave?: WolfxTsunamiWave;
	maxWave?: WolfxTsunamiWave;
}

/** Wolfx `jma_tsunami` の全国スナップショット。 */
export interface WolfxTsunamiData {
	type: 'jma_tsunami';
	status: 'uninitialized' | 'unknown' | 'active' | 'forecast_only' | 'cleared' | 'expired' | 'none_reported' | string;
	reason?: string;
	trusted?: boolean;
	validUntil?: string | null;
	report?: {
		id?: string;
		product?: string;
		time?: string;
		status?: string;
		issuedAt?: string;
		title?: string;
		validUntil?: string;
		eventIds?: string[];
	} | null;
	areas?: WolfxTsunamiArea[];
	observations?: unknown[];
	comments?: {
		forecast?: string;
		warning?: string;
		note?: string;
		text?: string;
	};
	text?: string;
	md5?: string;
}

export interface WolfxSpecialEqReport {
	id?: string;
	product?: string;
	time?: string | null;
	status?: string;
	eventIds?: string[];
	kind?: string;
	code?: string;
	label?: string;
	title?: string;
	text?: string;
	notice?: string;
	next?: string;
	appendix?: number;
}

/** Wolfx `jma_special_eq` の最新スナップショット。 */
export interface WolfxSpecialEqData {
	type: 'jma_special_eq';
	reports?: WolfxSpecialEqReport[];
	appendices?: string[];
	md5?: string;
}

export interface ConnectionLogEntry {
	type: 'info' | 'error' | 'warning';
	timestamp: Date;
	message: string;
}

export interface DataLogEntry {
	type: 'received' | 'processed' | 'error';
	timestamp: Date;
	data: unknown;
}
