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
	return String(report.id ?? report.product ?? index);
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
	const lines = [`【${title(report)}】`];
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

/** Wolfx `jma_special_eq` の新規・更新レポートだけを通知する。初回は baseline にする。 */
export function processWolfxSpecialEqData(input: unknown, now = Date.now()): void {
	if (!validateWolfxSpecialEqData(input)) {
		addToConnectionLog('error', new Date(), '[jma_special_eq] Invalid special earthquake payload');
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
}
