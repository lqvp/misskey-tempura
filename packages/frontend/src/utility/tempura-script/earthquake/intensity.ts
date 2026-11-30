/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import type { earthquakeSoundTypes } from '@/utility/sound.js';

/** 震度の canonical 表記から表示表記への対応。 */
export const shindoMap: Record<string, string> = {
	'1': '1',
	'2': '2',
	'3': '3',
	'4': '4',
	'5-': '5弱',
	'5+': '5強',
	'6-': '6弱',
	'6+': '6強',
	'7': '7',
};

/** 震度の大小比較順。 */
export const intensityOrder = ['1', '2', '3', '4', '5-', '5+', '6-', '6+', '7'];

/**
 * `5弱` / `震度5弱` / `5-` などの表記ゆれを canonical 表記に揃える。
 */
export function normalizeIntensity(intensity: string): string {
	return intensity
		.trim()
		.replace(/\s+/g, '')
		.replace(/^震度/, '')
		.replace('弱', '-')
		.replace('強', '+');
}

export function formatIntensity(intensity: string): string {
	const normalized = normalizeIntensity(intensity);
	return shindoMap[normalized] || intensity || '不明';
}

/** 震度を比較可能なインデックスに変換する (未知の震度は -1)。 */
export function getIntensityIndex(intensity: string): number {
	return intensityOrder.indexOf(normalizeIntensity(intensity));
}

/** ユーザー設定の最低通知震度。既定は 3。 */
export function getIntensityThreshold(): string {
	return prefer.s.earthquakeWarningIntensity || '3';
}

/** 震度がユーザー設定のしきい値以上かどうか。 */
export function intensityExceedsThreshold(intensity: string): boolean {
	if (!intensity) return false;

	const thresholdIndex = getIntensityIndex(getIntensityThreshold());
	const actualIndex = getIntensityIndex(intensity);
	return actualIndex >= thresholdIndex;
}

/** 震度表示に使う色。地震履歴 widget と速報表示で共通化する。 */
export function getShindoColor(intensityValue: string | number): { bg: string; fg: string } {
	const shindo = normalizeIntensity(String(intensityValue));

	if (String(intensityValue).trim() === '不明') {
		return { bg: '#999999', fg: '#FFFFFF' };
	}

	switch (shindo) {
		case '1': return { bg: '#6B7878', fg: '#FFFFFF' };
		case '2': return { bg: '#1E6EE6', fg: '#FFFFFF' };
		case '3': return { bg: '#32B464', fg: '#FFFFFF' };
		case '4': return { bg: '#FFE05D', fg: '#080808' };
		case '5-': return { bg: '#FFAA13', fg: '#080808' };
		case '5+': return { bg: '#EF700F', fg: '#080808' };
		case '6-': return { bg: '#E60000', fg: '#FFFFFF' };
		case '6+': return { bg: '#A00000', fg: '#FFFFFF' };
		case '7': return { bg: '#5D0090', fg: '#FFFFFF' };
		default: return { bg: 'var(--MI_THEME-panel)', fg: 'var(--MI_THEME-fg)' };
	}
}

/** 震度から適切な音声ファイルのタイプを決定する。 */
export function getSoundTypeForIntensity(
	intensityValue: string,
	isWarning: boolean,
	isCancel: boolean,
): keyof typeof earthquakeSoundTypes {
	if (isCancel) {
		return 'EEW_CANCELED';
	}

	const intensity = normalizeIntensity(intensityValue);
	const soundType = prefer.s.earthquakeWarningSoundType || 'auto';

	if (soundType === 'eew') {
		return isWarning && getIntensityIndex(intensity) >= getIntensityIndex('5-') ? 'EEW2' : 'EEW1';
	}

	if (soundType !== 'info' && isWarning) {
		return getIntensityIndex(intensity) >= getIntensityIndex('5-') ? 'EEW2' : 'EEW1';
	}

	switch (intensity) {
		case '1': return 'INFO_1';
		case '2': return 'INFO_2';
		case '3': return 'INFO_3';
		case '4': return 'INFO_4';
		case '5-': return 'INFO_5_MINUS';
		case '5+': return 'INFO_5_PLUS';
		case '6-': return 'INFO_6_MINUS';
		case '6+': return 'INFO_6_PLUS';
		case '7': return 'INFO_7';
		default: {
			if (soundType === 'info') return 'INFO_4';
			const intensityIndex = getIntensityIndex(intensity);
			if (intensityIndex >= 4) {
				return 'SHINDO2';
			} else if (intensityIndex >= 0) {
				return 'SHINDO1';
			} else {
				return 'SHINDO0';
			}
		}
	}
}
