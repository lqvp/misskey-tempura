/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import type { earthquakeSoundTypes } from '@/utility/sound.js';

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

export const intensityOrder = ['1', '2', '3', '4', '5-', '5+', '6-', '6+', '7'];

const INFO_SOUND_BY_INTENSITY: Record<string, keyof typeof earthquakeSoundTypes> = {
	'1': 'INFO_1',
	'2': 'INFO_2',
	'3': 'INFO_3',
	'4': 'INFO_4',
	'5-': 'INFO_5_MINUS',
	'5+': 'INFO_5_PLUS',
	'6-': 'INFO_6_MINUS',
	'6+': 'INFO_6_PLUS',
	'7': 'INFO_7',
};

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

export function getIntensityIndex(intensity: string): number {
	return intensityOrder.indexOf(normalizeIntensity(intensity));
}

export function getIntensityThreshold(): string {
	return prefer.s.earthquakeWarningIntensity || '3';
}

export function intensityExceedsThreshold(intensity: string): boolean {
	if (!intensity) return false;
	return getIntensityIndex(intensity) >= getIntensityIndex(getIntensityThreshold());
}

export function getShindoColor(intensityValue: string | number): { bg: string; fg: string } {
	if (String(intensityValue).trim() === '不明') return { bg: '#999999', fg: '#FFFFFF' };

	switch (normalizeIntensity(String(intensityValue))) {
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

function eewSound(intensity: string, isWarning: boolean): keyof typeof earthquakeSoundTypes {
	return isWarning && getIntensityIndex(intensity) >= getIntensityIndex('5-') ? 'EEW2' : 'EEW1';
}

export function getSoundTypeForIntensity(
	intensityValue: string,
	isWarning: boolean,
	isCancel: boolean,
): keyof typeof earthquakeSoundTypes {
	if (isCancel) return 'EEW_CANCELED';

	const intensity = normalizeIntensity(intensityValue);
	const soundType = prefer.s.earthquakeWarningSoundType || 'auto';
	if (soundType === 'eew') return eewSound(intensity, isWarning);
	if (soundType !== 'info' && isWarning) return eewSound(intensity, true);

	const infoSound = INFO_SOUND_BY_INTENSITY[intensity];
	if (infoSound != null) return infoSound;
	if (soundType === 'info') return 'INFO_4';

	const intensityIndex = getIntensityIndex(intensity);
	if (intensityIndex >= 4) return 'SHINDO2';
	if (intensityIndex >= 0) return 'SHINDO1';
	return 'SHINDO0';
}
