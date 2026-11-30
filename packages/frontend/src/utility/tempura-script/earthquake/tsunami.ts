/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { formatJSTTime } from './datetime.js';
import { deliverEarthquakeNotification } from './delivery.js';
import { addToConnectionLog, addToDataLog } from './logs.js';
import type { WolfxTsunamiArea, WolfxTsunamiData } from './types.js';

const LEVEL_RANK: Record<string, number> = {
	none: 0,
	cleared: 0,
	forecast: 1,
	advisory: 2,
	warning: 3,
	major_warning: 4,
};

const LEVEL_LABELS: Record<string, string> = {
	major_warning: '大津波警報',
	warning: '津波警報',
	advisory: '津波注意報',
	forecast: '津波予報',
	cleared: '解除',
	none: '津波なし',
};

type TrackedTsunamiEvent = {
	signature: string;
	notified: boolean;
	updatedAt: number;
};

const events = new Map<string, TrackedTsunamiEvent>();
const MAX_TRACKED_EVENTS = 20;
const EVENT_TTL_MS = 24 * 60 * 60 * 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
	return value != null && typeof value === 'object' && !Array.isArray(value);
}

export function validateWolfxTsunamiData(input: unknown): input is WolfxTsunamiData {
	if (!isRecord(input) || input.type !== 'jma_tsunami') return false;
	if (typeof input.status !== 'string' || input.status.length === 0) return false;
	if (input.trusted !== undefined && typeof input.trusted !== 'boolean') return false;
	if (input.validUntil !== undefined && input.validUntil !== null && typeof input.validUntil !== 'string') return false;
	if (input.areas !== undefined && (!Array.isArray(input.areas) || input.areas.some(area => (
		!isRecord(area) || typeof area.name !== 'string' || typeof area.level !== 'string'
	)))) return false;
	return true;
}

function isTrusted(data: WolfxTsunamiData, now: number): boolean {
	if (!data.trusted || !data.validUntil) return false;
	const validUntil = Date.parse(data.validUntil);
	return Number.isFinite(validUntil) && validUntil > now;
}

function signature(data: WolfxTsunamiData): string {
	const report = data.report ? { ...data.report } : data.report;
	if (report) delete report.validUntil;
	return JSON.stringify([
		data.status,
		report,
		data.areas ?? [],
		data.observations ?? [],
		data.comments ?? {},
		data.text ?? '',
	]);
}

function eventKey(data: WolfxTsunamiData): string {
	return data.report?.eventIds?.[0] || data.report?.id || 'current';
}

function highestLevel(areas: WolfxTsunamiArea[] | undefined): string {
	let highest = 'none';
	for (const area of areas ?? []) {
		if ((LEVEL_RANK[area.level] ?? -1) > (LEVEL_RANK[highest] ?? -1)) {
			highest = area.level;
		}
	}
	return highest;
}

function compactText(value: string | undefined, maxLength = 220): string {
	if (!value) return '';
	const compact = value.replace(/\s+/g, ' ').trim();
	if (compact.length <= maxLength) return compact;
	return `${compact.slice(0, maxLength)}…`;
}

function formatArea(area: WolfxTsunamiArea): string {
	const wave = area.maxWave?.text ?? area.firstWave?.text ?? area.maxWave?.condition ?? area.firstWave?.condition;
	return wave ? `${area.name}（${wave}）` : area.name;
}

export function formatTsunamiMessage(data: WolfxTsunamiData): string {
	if (data.report?.status === 'cancelled') {
		return '【津波情報 取消】\n先ほどの津波情報は取り消されました。最新の公式情報を確認してください。';
	}

	const level = highestLevel(data.areas);
	if (data.status === 'cleared' || level === 'cleared') {
		return '【津波情報】\n津波警報・注意報は解除されました。';
	}

	const levelLabel = LEVEL_LABELS[level] ?? data.report?.title ?? '津波情報';
	const lines = [`【${levelLabel}】`];
	const issuedAt = data.report?.issuedAt ?? data.report?.time;
	if (issuedAt) {
		lines.push(`発表時刻: ${formatJSTTime(issuedAt)}`);
	}

	const areas = (data.areas ?? []).filter(area => area.level !== 'cleared' && area.level !== 'none');
	if (areas.length > 0) {
		lines.push(`対象地域: ${areas.slice(0, 5).map(formatArea).join('、')}${areas.length > 5 ? ` ほか${areas.length - 5}地域` : ''}`);
	}

	const comment = compactText(data.comments?.warning ?? data.comments?.forecast ?? data.text);
	if (comment) lines.push(comment);
	return lines.join('\n');
}

function pruneEvents(now: number): void {
	for (const [key, event] of events) {
		if (now - event.updatedAt > EVENT_TTL_MS) events.delete(key);
	}
	while (events.size > MAX_TRACKED_EVENTS) {
		const oldest = events.keys().next().value;
		if (oldest == null) break;
		events.delete(oldest);
	}
}

function soundTypeFor(data: WolfxTsunamiData): 'EEW_CANCELED' | 'EEW2' | 'EEW1' {
	if (data.report?.status === 'cancelled' || data.status === 'cleared') return 'EEW_CANCELED';
	return highestLevel(data.areas) === 'major_warning' || highestLevel(data.areas) === 'warning' ? 'EEW2' : 'EEW1';
}

/** Wolfx の津波スナップショットを検証し、状態変化時だけ通知する。 */
export function processWolfxTsunamiData(input: unknown, now = Date.now()): void {
	if (!validateWolfxTsunamiData(input)) {
		if ((input as { type?: unknown } | null)?.type === 'jma_tsunami') {
			addToConnectionLog('error', new Date(), '[jma_tsunami] Invalid tsunami payload');
		}
		return;
	}

	pruneEvents(now);

	if (!isTrusted(input, now)) {
		addToConnectionLog('warning', new Date(), `[jma_tsunami] Ignoring untrusted or expired tsunami state: ${input.status}`);
		return;
	}

	const key = eventKey(input);
	const nextSignature = signature(input);
	const existing = events.get(key);
	if (existing?.signature === nextSignature) return;

	const level = highestLevel(input.areas);
	const isCancellation = input.report?.status === 'cancelled';
	const isCleared = input.status === 'cleared' || level === 'cleared';
	const hasWarning = level === 'major_warning' || level === 'warning' || level === 'advisory';
	const hasForecast = level === 'forecast';
	const shouldNotify =
		(hasWarning && input.status === 'active') ||
		(hasForecast && input.status === 'forecast_only' && prefer.s.enableTsunamiForecastNotification) ||
		((isCancellation || isCleared) && (existing?.notified ?? false));

	const tracked: TrackedTsunamiEvent = {
		signature: nextSignature,
		notified: existing?.notified ?? false,
		updatedAt: now,
	};
	events.set(key, tracked);

	if (!shouldNotify) return;

	const message = formatTsunamiMessage(input);
	deliverEarthquakeNotification(message, soundTypeFor(input));
	tracked.notified = true;

	if ((prefer.s.earthquakeWarningLogLevel || 'none') === 'detailed') {
		addToDataLog('processed', new Date(), { source: 'jma_tsunami', key, status: input.status, level });
	}
}

/** テスト用: 津波イベント処理状態を初期化する。 */
export function resetTsunamiEventState(): void {
	events.clear();
}
