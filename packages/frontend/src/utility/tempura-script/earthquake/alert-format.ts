/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { formatJSTTime } from './datetime.js';
import { formatIntensity } from './intensity.js';
import type { EarthquakeAlertData } from './types.js';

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

function isPlumOnlyReport(data: EarthquakeAlertData): boolean {
	return data.CodeType.includes('最大予測震度のみ');
}

export function formatEarthquakeDepth(data: EarthquakeAlertData): string {
	if (data.Depth === 0) return '';
	if ((data.isAssumption || isPlumOnlyReport(data)) && data.Depth === 10) {
		return '深さ約10km（仮定値）';
	}
	return `深さ約${data.Depth}km`;
}

function formatOriginTime(value: string): string {
	return formatJSTTime(value);
}

/** 地震速報のトースト文言を整形する。 */
export function formatAlertMessage(data: EarthquakeAlertData): string {
	const intensity = formatIntensity(data.MaxIntensity);
	const location = data.Hypocenter || '場所不明';
	const details = [formatEarthquakeDepth(data), formatEarthquakeMagnitude(data)].filter(Boolean).join(' ');
	const notificationStyle = prefer.s.earthquakeWarningNotificationStyle || 'standard';

	if (data.isCancel) {
		if (notificationStyle === 'simple') {
			return '【地震速報 取消】先ほどの速報は取り消されました';
		}
		return '【地震速報 取消】\n先ほどの緊急地震速報は取り消されました。実際の揺れはなかった可能性があります。';
	}

	if (notificationStyle === 'simple') {
		return `【地震速報】${location} 最大震度${intensity}`;
	}

	if (notificationStyle === 'detailed') {
		const time = formatOriginTime(data.OriginTime);
		const isFinal = data.isFinal ? '(最終報)' : '';
		const isTraining = data.isTraining ? '【訓練】' : '';
		const isWarn = data.isWarn ? '【警報】' : '【予報】';
		const detailLine = details ? `\n${details}` : '';

		return `${isTraining}${isWarn}${isFinal}\n地震発生時刻: ${time}\n震源地: ${location}${detailLine}\n最大震度: ${intensity}`;
	}

	const detailLine = details ? `\n${details}` : '';
	return `【地震速報】\n震源地: ${location}${detailLine}\n最大震度: ${intensity}`;
}
