/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { BaselineCoordinator, SnapshotDiffTracker } from '@tempura/frontend/utility/tempura-script/earthquake/snapshot-diff-tracker.js';
import { formatJSTDateTimeMinutes } from '@tempura/frontend/utility/tempura-script/earthquake/datetime.js';
import { deliverEarthquakeNotification } from '@tempura/frontend/utility/tempura-script/earthquake/delivery.js';
import { addToConnectionLog, addToDataLog } from '@tempura/frontend/utility/tempura-script/earthquake/logs.js';
import { compactWhitespace, errorMessage, isRecord, stableJson } from '@tempura/frontend/utility/tempura-script/earthquake/shared.js';
import type { WolfxSpecialEqData, WolfxSpecialEqReport } from '@tempura/frontend/utility/tempura-script/earthquake/types.js';

const IMPORTANT_PRODUCTS = new Set(['VYSE50', 'VYSE51', 'VYSE60']);

const PRODUCT_LABELS: Record<string, string> = {
	VYSE50: '南海トラフ地震臨時情報',
	VYSE51: '南海トラフ地震臨時情報（解説）',
	VYSE52: '南海トラフ地震関連解説情報',
	VYSE60: '北海道・三陸沖後発地震注意情報',
};

type PendingPayload = {
	payload: WolfxSpecialEqData;
	now: number;
};

export function validateWolfxSpecialEqData(input: unknown): input is WolfxSpecialEqData {
	if (!isRecord(input) || input.type !== 'jma_special_eq') return false;
	if (input.reports !== undefined && (!Array.isArray(input.reports) || input.reports.some(report => !isRecord(report)))) return false;
	if (input.appendices !== undefined && !Array.isArray(input.appendices)) return false;
	return true;
}

function signature(report: WolfxSpecialEqReport, appendix = ''): string {
	return stableJson([
		report.product ?? '',
		report.time ?? '',
		report.status ?? '',
		report.eventIds ?? [],
		report.kind ?? '',
		report.code ?? '',
		report.label ?? '',
		report.title ?? '',
		report.text ?? '',
		report.notice ?? '',
		report.next ?? '',
		report.appendix ?? '',
		appendix,
	]);
}

function reportKey(report: WolfxSpecialEqReport, appendix = ''): string {
	return report.id != null ? String(report.id) : signature(report, appendix);
}

function title(report: WolfxSpecialEqReport): string {
	const label = PRODUCT_LABELS[report.product ?? ''] ?? report.label ?? report.title ?? '特別地震情報';
	return report.kind ? `${label}（${report.kind}）` : label;
}

export function formatSpecialEqMessage(report: WolfxSpecialEqReport): string {
	const heading = report.status ? `${title(report)}・${report.status}` : title(report);
	const lines = [`【${heading}】`];
	if (report.time) lines.push(`発表時刻: ${formatJSTDateTimeMinutes(report.time)}`);
	const body = compactWhitespace(report.text ?? report.title);
	if (body) lines.push(body);
	const notice = compactWhitespace(report.notice, 160);
	if (notice) lines.push(notice);
	return lines.join('\n');
}

class SpecialEqProcessor {
	private readonly trackedReports = new SnapshotDiffTracker({ maxEntries: Number.POSITIVE_INFINITY });
	private readonly baseline = new BaselineCoordinator<PendingPayload>(pending => {
		this.process(pending.payload, pending.now);
	});

	public initializeBaseline(): void {
		this.baseline.initialize(async () => {
			try {
				const response = await window.fetch('https://api.wolfx.jp/jma_special_eq.json', { cache: 'no-store' });
				if (!response.ok) throw new Error(`Failed to fetch special earthquake baseline: ${response.status}`);

				const payload = await response.json();
				const typedPayload = isRecord(payload) ? { ...payload, type: 'jma_special_eq' } : payload;
				if (!validateWolfxSpecialEqData(typedPayload)) throw new Error('Invalid special earthquake baseline');

				this.remember(typedPayload, Date.now());
				addToConnectionLog('info', new Date(), `[jma_special_eq] Initialized baseline with ${typedPayload.reports?.length ?? 0} reports`);
				return true;
			} catch (error) {
				addToConnectionLog('error', new Date(), `[jma_special_eq] Failed to initialize baseline: ${errorMessage(error)}`);
				return false;
			}
		});
	}

	public process(input: unknown, now = Date.now()): void {
		if (!validateWolfxSpecialEqData(input)) {
			addToConnectionLog('error', new Date(), '[jma_special_eq] Invalid special earthquake payload');
			return;
		}
		if (this.baseline.deferIfLoading({ payload: input, now })) return;

		if (!this.baseline.isReady()) {
			this.remember(input, now);
			this.baseline.markReady();
			addToConnectionLog('info', new Date(), `[jma_special_eq] Initialized baseline with ${input.reports?.length ?? 0} reports`);
			return;
		}

		const appendices = input.appendices ?? [];
		for (const report of input.reports ?? []) {
			const appendix = typeof report.appendix === 'number' ? appendices[report.appendix] ?? '' : '';
			const key = reportKey(report, appendix);
			const transition = this.trackedReports.record({
				key,
				signature: signature(report, appendix),
				state: {},
			}, now);
			if (!transition.changed) continue;
			if (!IMPORTANT_PRODUCTS.has(String(report.product ?? ''))) continue;

			deliverEarthquakeNotification(formatSpecialEqMessage(report));
			this.trackedReports.markNotified(key, now);
			if ((prefer.s.earthquakeWarningLogLevel || 'none') === 'detailed') {
				addToDataLog('processed', new Date(now), { source: 'jma_special_eq', product: report.product ?? '', id: key });
			}
		}
	}

	public reset(): void {
		this.trackedReports.reset();
		this.baseline.reset();
	}

	private remember(data: WolfxSpecialEqData, now: number): void {
		const appendices = data.appendices ?? [];
		this.trackedReports.remember((data.reports ?? []).map(report => {
			const appendix = typeof report.appendix === 'number' ? appendices[report.appendix] ?? '' : '';
			return {
				key: reportKey(report, appendix),
				signature: signature(report, appendix),
				state: {},
			};
		}), now);
	}
}

const processor = new SpecialEqProcessor();

/** 接続直後の履歴を REST snapshot から baseline 化し、最初の新着を誤って捨てないようにする。 */
export function initializeSpecialEqBaseline(): void {
	processor.initializeBaseline();
}

/** Wolfx `jma_special_eq` の新規・更新レポートだけを通知する。初回履歴は baseline にする。 */
export function processWolfxSpecialEqData(input: unknown, now = Date.now()): void {
	processor.process(input, now);
}

export function resetSpecialEqState(): void {
	processor.reset();
}
