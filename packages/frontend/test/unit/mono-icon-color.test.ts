/*
 * SPDX-FileCopyrightText: chan-mai
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { hexToHsv, hsvToHex, normalizeMonoIconColor } from '@/utility/mono-icon-color.js';

describe('normalizeMonoIconColor', () => {
	test('normalizes 6-digit hex to lowercase', () => {
		expect(normalizeMonoIconColor('#AABBCC')).toBe('#aabbcc');
		expect(normalizeMonoIconColor('#aabbcc')).toBe('#aabbcc');
	});

	test('expands 3-digit hex', () => {
		expect(normalizeMonoIconColor('#AbC')).toBe('#aabbcc');
	});

	test('trims surrounding whitespace', () => {
		expect(normalizeMonoIconColor('  #112233  ')).toBe('#112233');
	});

	test('rejects invalid colors', () => {
		expect(normalizeMonoIconColor('')).toBeNull();
		expect(normalizeMonoIconColor('112233')).toBeNull();
		expect(normalizeMonoIconColor('#11223')).toBeNull();
		expect(normalizeMonoIconColor('#1122334')).toBeNull();
		expect(normalizeMonoIconColor('#gggggg')).toBeNull();
		expect(normalizeMonoIconColor('red')).toBeNull();
	});
});

describe('hexToHsv', () => {
	test('converts primaries to hue degrees', () => {
		expect(hexToHsv('#ff0000')).toEqual({ h: 0, s: 1, v: 1 });
		expect(hexToHsv('#00ff00')?.h).toBe(120);
		expect(hexToHsv('#0000ff')?.h).toBe(240);
	});

	test('reports grayscale without hue', () => {
		expect(hexToHsv('#ffffff')).toEqual({ h: 0, s: 0, v: 1 });
		expect(hexToHsv('#000000')).toEqual({ h: 0, s: 0, v: 0 });
		expect(hexToHsv('#808080')?.s).toBe(0);
	});

	test('accepts 3-digit hex', () => {
		expect(hexToHsv('#abc')).toEqual(hexToHsv('#aabbcc'));
	});

	test('rejects invalid colors', () => {
		expect(hexToHsv('red')).toBeNull();
		expect(hexToHsv('#11223')).toBeNull();
	});
});

describe('hsvToHex', () => {
	test('converts hue to hex', () => {
		expect(hsvToHex(0, 1, 1)).toBe('#ff0000');
		expect(hsvToHex(60, 1, 1)).toBe('#ffff00');
		expect(hsvToHex(120, 1, 1)).toBe('#00ff00');
		expect(hsvToHex(180, 1, 1)).toBe('#00ffff');
		expect(hsvToHex(240, 1, 1)).toBe('#0000ff');
		expect(hsvToHex(300, 1, 1)).toBe('#ff00ff');
	});

	test('wraps hue and clamps saturation and value', () => {
		expect(hsvToHex(360, 1, 1)).toBe('#ff0000');
		expect(hsvToHex(-60, 1, 1)).toBe('#ff00ff');
		expect(hsvToHex(0, 0, 1)).toBe('#ffffff');
		expect(hsvToHex(0, 2, -1)).toBe('#000000');
	});

	test('round-trips every hex it parses', () => {
		for (const hex of ['#123456', '#fedcba', '#00ff88', '#080a14', '#ffffff', '#000000']) {
			const parsed = hexToHsv(hex);
			expect(parsed).not.toBeNull();
			if (parsed == null) continue;
			expect(hsvToHex(parsed.h, parsed.s, parsed.v)).toBe(hex);
		}
	});
});
