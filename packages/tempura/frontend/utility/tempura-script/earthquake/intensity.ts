/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';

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
