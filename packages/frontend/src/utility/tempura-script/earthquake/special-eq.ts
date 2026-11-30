/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { formatJSTDateTimeMinutes } from './datetime.js';
import { deliverEarthquakeNotification } from './delivery.js';
import { addToConnectionLog, addToDataLog } from './logs.js';
import type { WolfxSpecialEqData, WolfxSpecialEqReport } from './types.js';

const IMPORTANT_PRODUCTS = new Set(['VYSE50', 'VYSE51', 'VYSE60']);

const PRODUCT_LABELS: Record<string, string> = {
	VYSE50: '南海トラフ地震臨時情報',
	VYSE51: '南海トラフ地震臨時情報（解説）',
	VYSE52: '南海トラフ地震関連解説情報',
	VYSE60: '北海道・三陸沖後発地震注意情報',
};

const trackedReports = new Map<string, string>();
let hasBaseline = false;
let baselinePromise: Promise<boolean> | null = null;
let pendingPayload: WolfxSpecialEqData | null = null;
let flushScheduled = false;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value != null;
}

export function validateWolfxSpecialEqData(input: unknown): input is WolfxSpecialEqData {
	if (!isRecord(input) || input.type !== 'jma_special_eq') return false;
	if (input.reports !== undefined && (!Array.isArray(input.reports) || input.reports.some(report => !isRecord(report)))) return false;
	if (input.appendices !== undefined && !Array.isArray(input.appendices)) return false;
	return true;
}

function reportKey(report: WolfxSpecialEqReport, index: number): string {
	if (report.id != null) return String(report.id);
	return JSON.stringify([
		report.product ?? '',
		report.time ?? '',
		report.eventIds ?? [],
		report.kind ?? '',
		report.code ?? '',
		report.label ?? '',
		report.title ?? '',
		index,
	]);
}

function signature(report: WolfxSpecialEqReport, appendix = ''): string {
	return JSON.stringify([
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

function compact(value: string | undefined, maxLength = 220): string {
	if (!value) return '';
	const text = value.replace(/\s+/g, ' ').trim();
	return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

function title(report: WolfxSpecialEqReport): string {
	const product = report.product ?? '';
	const label = PRODUCT_LABELS[product] ?? report.label ?? report.title ?? '特別地震情報';
	return report.kind ? `${label}（${report.kind}）` : label;
}

export function formatSpecialEqMessage(report: WolfxSpecialEqReport): string {
	const heading = report.status ? `${title(report)}・${report.status}` : title(report);
	const lines = [`【${heading}】`];
	if (report.time) lines.push(`発表時刻: ${formatJSTDateTimeMinutes(report.time)}`);
	const body = compact(report.text ?? report.title);
	if (body) lines.push(body);
	const notice = compact(report.notice, 160);
	if (notice) lines.push(notice);
	return lines.join('\n');
}

function remember(data: WolfxSpecialEqData): void {
	const appendices = data.appendices ?? [];
	(data.reports ?? []).forEach((report, index) => {
		const appendix = typeof report.appendix === 'number' ? appendices[report.appendix] ?? '' : '';
		trackedReports.set(reportKey(report, index), signature(report, appendix));
	});
}

/** 接続直後の履歴を REST snapshot から baseline 化し、最初の新着を誤って捨てないようにする。 */
export function initializeSpecialEqBaseline(): void {
	if (hasBaseline || baselinePromise) return;

	baselinePromise = window.fetch('https://api.wolfx.jp/jma_special_eq.json', { cache: 'no-store' })
		.then(response => {
			if (!response.ok) throw new Error(`Failed to fetch special earthquake baseline: ${response.status}`);
			return response.json() as Promise<unknown>;
		})
		.then(payload => {
			if (!validateWolfxSpecialEqData(payload)) throw new Error('Invalid special earthquake baseline');
			remember(payload);
			hasBaseline = true;
			addToConnectionLog('info', new Date(), `[jma_special_eq] Initialized baseline with ${payload.reports?.length ?? 0} reports`);
			return true;
		})
		.catch(error => {
			addToConnectionLog('error', new Date(), `[jma_special_eq] Failed to initialize baseline: ${error instanceof Error ? error.message : String(error)}`);
			return false;
		});
}

/** Wolfx `jma_special_eq` の新規・更新レポートだけを通知する。初回履歴は baseline にする。 */
export function processWolfxSpecialEqData(input: unknown, now = Date.now()): void {
	if (!validateWolfxSpecialEqData(input)) {
		addToConnectionLog('error', new Date(), '[jma_special_eq] Invalid special earthquake payload');
		return;
	}

	if (!hasBaseline && baselinePromise) {
		pendingPayload = input;
		if (!flushScheduled) {
			flushScheduled = true;
			void baselinePromise.finally(() => {
				flushScheduled = false;
				baselinePromise = null;
				const next = pendingPayload;
				pendingPayload = null;
				if (next != null) processWolfxSpecialEqData(next, now);
			});
		}
		return;
	}

	if (!hasBaseline) {
		remember(input);
		hasBaseline = true;
		addToConnectionLog('info', new Date(), `[jma_special_eq] Initialized baseline with ${input.reports?.length ?? 0} reports`);
		return;
	}

	const appendices = input.appendices ?? [];
	(input.reports ?? []).forEach((report, index) => {
		const key = reportKey(report, index);
		const appendix = typeof report.appendix === 'number' ? appendices[report.appendix] ?? '' : '';
		const nextSignature = signature(report, appendix);
		if (trackedReports.get(key) === nextSignature) return;

		trackedReports.set(key, nextSignature);
		if (!IMPORTANT_PRODUCTS.has(String(report.product ?? ''))) return;

		deliverEarthquakeNotification(formatSpecialEqMessage(report), 'INFO_3');

		if ((prefer.s.earthquakeWarningLogLevel || 'none') === 'detailed') {
			addToDataLog('processed', new Date(now), { source: 'jma_special_eq', product: report.product ?? '', id: key });
		}
	});
}

/** テスト用: 特別地震情報の処理状態を初期化する。 */
export function resetSpecialEqState(): void {
	trackedReports.clear();
	hasBaseline = false;
	baselinePromise = null;
	pendingPayload = null;
	flushScheduled = false;
}
