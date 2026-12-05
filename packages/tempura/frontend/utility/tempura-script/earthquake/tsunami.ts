/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { formatJSTTime } from '@tempura/frontend/utility/tempura-script/earthquake/datetime.js';
import { deliverEarthquakeNotification } from '@tempura/frontend/utility/tempura-script/earthquake/delivery.js';
import { addToConnectionLog, addToDataLog } from '@tempura/frontend/utility/tempura-script/earthquake/logs.js';
import { compactWhitespace, isRecord, stableJson } from '@tempura/frontend/utility/tempura-script/earthquake/shared.js';
import { SnapshotDiffTracker } from '@tempura/frontend/utility/tempura-script/earthquake/snapshot-diff-tracker.js';
import type { TrackedSnapshotEntry } from '@tempura/frontend/utility/tempura-script/earthquake/snapshot-diff-tracker.js';
import type { WolfxTsunamiArea, WolfxTsunamiData } from '@tempura/frontend/utility/tempura-script/earthquake/types.js';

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

const MAX_TRACKED_EVENTS = 20;
const EVENT_TTL_MS = 24 * 60 * 60 * 1000;

type TsunamiSnapshotState = {
	reportIds: string[];
};

type TrackedTsunamiEvent = Readonly<TrackedSnapshotEntry<TsunamiSnapshotState>>;

export function validateWolfxTsunamiData(input: unknown): input is WolfxTsunamiData {
	if (!isRecord(input) || input.type !== 'jma_tsunami') return false;
	if (typeof input.status !== 'string' || input.status.length === 0) return false;
	if (input.trusted !== undefined && typeof input.trusted !== 'boolean') return false;
	if (input.validUntil !== undefined && input.validUntil !== null && typeof input.validUntil !== 'string') return false;
	if (input.areas !== undefined && (!Array.isArray(input.areas) || input.areas.some(area => (
		!isRecord(area) || typeof area.name !== 'string' || typeof area.level !== 'string'
	)))) return false;
	if (input.text !== undefined && typeof input.text !== 'string') return false;
	if (input.comments !== undefined) {
		if (!isRecord(input.comments)) return false;
		for (const key of ['forecast', 'warning', 'note', 'text']) {
			if (input.comments[key] !== undefined && typeof input.comments[key] !== 'string') return false;
		}
	}
	return true;
}

function isAllAreasCleared(areas: WolfxTsunamiArea[] | undefined): boolean {
	return (areas?.length ?? 0) > 0 && (areas ?? []).every(area => area.level === 'cleared');
}

function isCleared(data: WolfxTsunamiData): boolean {
	return data.status === 'cleared' || isAllAreasCleared(data.areas);
}

function isCancellation(data: WolfxTsunamiData): boolean {
	return data.report?.status === 'cancelled';
}

function highestLevel(areas: WolfxTsunamiArea[] | undefined): string {
	let highest = 'none';
	for (const area of areas ?? []) {
		if ((LEVEL_RANK[area.level] ?? -1) > (LEVEL_RANK[highest] ?? -1)) highest = area.level;
	}
	return highest;
}

function isTrustedSnapshot(data: WolfxTsunamiData, now: number): boolean {
	if (!data.trusted || !data.validUntil) return false;
	const validUntil = Date.parse(data.validUntil);
	return Number.isFinite(validUntil) && validUntil > now;
}

function signature(data: WolfxTsunamiData): string {
	if (isCancellation(data)) return 'cancelled';
	if (isCleared(data)) return 'cleared';

	const report = data.report ? { ...data.report } : data.report;
	if (report) delete report.validUntil;
	return stableJson([
		data.status,
		report,
		data.areas ?? [],
		data.comments ?? {},
		data.text ?? '',
	]);
}

function formatArea(area: WolfxTsunamiArea): string {
	const wave = area.maxWave?.text ?? area.firstWave?.text ?? area.maxWave?.condition ?? area.firstWave?.condition;
	return wave ? `${area.name}（${wave}）` : area.name;
}

export function formatTsunamiMessage(data: WolfxTsunamiData): string {
	if (isCancellation(data)) {
		return '【津波情報 取消】\n先ほどの津波情報は取り消されました。最新の公式情報を確認してください。';
	}
	if (isCleared(data)) {
		return '【津波情報】\n津波警報・注意報は解除されました。';
	}

	const level = highestLevel(data.areas);
	const lines = [`【${LEVEL_LABELS[level] ?? data.report?.title ?? '津波情報'}】`];
	const issuedAt = data.report?.issuedAt ?? data.report?.time;
	if (issuedAt) lines.push(`発表時刻: ${formatJSTTime(issuedAt)}`);

	const areas = (data.areas ?? []).filter(area => area.level !== 'cleared' && area.level !== 'none');
	const groups = new Map<string, WolfxTsunamiArea[]>();
	for (const area of areas) {
		const group = groups.get(area.level) ?? [];
		group.push(area);
		groups.set(area.level, group);
	}
	const groupedLines = [...groups.entries()]
		.sort((a, b) => (LEVEL_RANK[b[0]] ?? -1) - (LEVEL_RANK[a[0]] ?? -1))
		.map(([groupLevel, groupAreas]) => `${LEVEL_LABELS[groupLevel] ?? groupLevel}: ${groupAreas.slice(0, 3).map(formatArea).join('、')}${groupAreas.length > 3 ? ` ほか${groupAreas.length - 3}地域` : ''}`);
	lines.push(...groupedLines.slice(0, 4));

	const comment = compactWhitespace(data.comments?.warning ?? data.comments?.forecast ?? data.text);
	if (comment) lines.push(comment);
	return lines.join('\n');
}

class TsunamiEventTracker {
	private readonly events = new SnapshotDiffTracker<TsunamiSnapshotState>({
		maxEntries: MAX_TRACKED_EVENTS,
		ttlMs: EVENT_TTL_MS,
	});

	public process(input: unknown, now = Date.now()): void {
		if (!validateWolfxTsunamiData(input)) {
			if ((input as { type?: unknown } | null)?.type === 'jma_tsunami') {
				addToConnectionLog('error', new Date(), '[jma_tsunami] Invalid tsunami payload');
			}
			return;
		}

		this.events.prune(now);
		const key = this.resolveEventKey(input);
		const nextSignature = signature(input);
		let prior = this.events.get(key);

		// 同一解除スナップショットでも report id だけ後から増えることがある。
		// 署名比較で早期 return する前に、信頼できる payload の id だけは紐付けへ残す。
		if (prior != null && input.report?.id && !prior.state.reportIds.includes(input.report.id) && this.isUsable(input, prior, now)) {
			prior = this.events.updateState(key, {
				reportIds: [...prior.state.reportIds, input.report.id],
			}) ?? prior;
		}

		if (prior?.signature === nextSignature) return;
		if (!this.isUsable(input, prior, now)) {
			addToConnectionLog('warning', new Date(), `[jma_tsunami] Ignoring untrusted or expired tsunami state: ${input.status}`);
			return;
		}

		this.events.record({
			key,
			signature: nextSignature,
			state: {
				reportIds: [...new Set([...(prior?.state.reportIds ?? []), ...(input.report?.id ? [input.report.id] : [])])],
			},
		}, now);

		if (!this.shouldNotify(input, prior)) return;

		deliverEarthquakeNotification(formatTsunamiMessage(input));
		this.events.markNotified(key, now);

		if ((prefer.s.earthquakeWarningLogLevel || 'none') === 'detailed') {
			addToDataLog('processed', new Date(), { source: 'jma_tsunami', key, status: input.status, level: highestLevel(input.areas) });
		}
	}

	public reset(): void {
		this.events.reset();
	}

	private isUsable(data: WolfxTsunamiData, prior: TrackedTsunamiEvent | undefined, now: number): boolean {
		return isTrustedSnapshot(data, now) || (isCancellation(data) && (prior?.notified ?? false));
	}

	private shouldNotify(data: WolfxTsunamiData, prior: TrackedTsunamiEvent | undefined): boolean {
		const level = highestLevel(data.areas);
		const hasWarning = level === 'major_warning' || level === 'warning' || level === 'advisory';
		const hasForecast = level === 'forecast';

		if (hasWarning && data.status === 'active') return true;
		if (hasForecast && data.status === 'forecast_only' && prefer.s.enableTsunamiForecastNotification) return true;
		return (isCancellation(data) || isCleared(data)) && (prior?.notified ?? false);
	}

	private resolveEventKey(data: WolfxTsunamiData): string {
		if (data.report?.eventIds?.[0]) return data.report.eventIds[0];

		if (data.report?.id) {
			for (const [key, event] of this.events.snapshot()) {
				if (event.state.reportIds.includes(data.report.id)) return key;
			}
			return `report:${data.report.id}`;
		}

		const latestNotified = [...this.events.snapshot().entries()]
			.filter(([, event]) => event.notified)
			.sort((a, b) => b[1].updatedAt - a[1].updatedAt)[0];
		return latestNotified?.[0] ?? 'current';
	}
}

const tracker = new TsunamiEventTracker();

/** Wolfx の津波スナップショットを検証し、状態変化時だけ通知する。 */
export function processWolfxTsunamiData(input: unknown, now = Date.now()): void {
	tracker.process(input, now);
}

export function resetTsunamiEventState(): void {
	tracker.reset();
}
