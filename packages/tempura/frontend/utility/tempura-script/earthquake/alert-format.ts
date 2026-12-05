/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { formatJSTTime } from '@tempura/frontend/utility/tempura-script/earthquake/datetime.js';
import { formatIntensity } from '@tempura/frontend/utility/tempura-script/earthquake/intensity.js';
import type { EarthquakeAlertData } from '@tempura/frontend/utility/tempura-script/earthquake/types.js';

export function getEarthquakeMagnitude(data: EarthquakeAlertData): number | null {
	const magnitude = data.Magnitude ?? data.Magunitude;
	return typeof magnitude === 'number' && Number.isFinite(magnitude) ? magnitude : null;
}

export function formatEarthquakeMagnitude(data: EarthquakeAlertData): string {
	const magnitude = getEarthquakeMagnitude(data);
	if (magnitude == null || magnitude === 0) return '';
	if (data.isAssumption && magnitude === 1) return 'M1.0（仮定値）';
	return `M${magnitude}`;
}

export function formatEarthquakeDepth(data: EarthquakeAlertData): string {
	if (data.Depth === 0) return '';
	if ((data.isAssumption || data.CodeType.includes('最大予測震度のみ')) && data.Depth === 10) {
		return '深さ約10km（仮定値）';
	}
	return `深さ約${data.Depth}km`;
}

function detailLine(data: EarthquakeAlertData): string {
	const details = [formatEarthquakeDepth(data), formatEarthquakeMagnitude(data)].filter(Boolean).join(' ');
	return details ? `\n${details}` : '';
}

function formatCancelMessage(style: string): string {
	return style === 'simple'
		? '【地震速報 取消】先ほどの速報は取り消されました'
		: '【地震速報 取消】\n先ほどの緊急地震速報は取り消されました。実際の揺れはなかった可能性があります。';
}

/** 地震速報のトースト文言を整形する。 */
export function formatAlertMessage(data: EarthquakeAlertData): string {
	const intensity = formatIntensity(data.MaxIntensity);
	const location = data.Hypocenter || '場所不明';
	const style = prefer.s.earthquakeWarningNotificationStyle || 'standard';

	if (data.isCancel) return formatCancelMessage(style);
	if (style === 'simple') return `【地震速報】${location} 最大震度${intensity}`;

	if (style === 'detailed') {
		const flags = `${data.isTraining ? '【訓練】' : ''}${data.isWarn ? '【警報】' : '【予報】'}${data.isFinal ? '(最終報)' : ''}`;
		return `${flags}\n地震発生時刻: ${formatJSTTime(data.OriginTime)}\n震源地: ${location}${detailLine(data)}\n最大震度: ${intensity}`;
	}

	return `【地震速報】\n震源地: ${location}${detailLine(data)}\n最大震度: ${intensity}`;
}
