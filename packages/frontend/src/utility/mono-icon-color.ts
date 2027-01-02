/*
 * SPDX-FileCopyrightText: chan-mai
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const monoIconColorRegex = /^#(?:[0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/;

export function normalizeMonoIconColor(input: string): string | null {
	const value = input.trim();
	if (!monoIconColorRegex.test(value)) return null;

	const hex = value.slice(1).toLowerCase();
	if (hex.length === 3) {
		return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`;
	}
	return `#${hex}`;
}

export type MonoIconHsv = {
	h: number;
	s: number;
	v: number;
};

export function hexToHsv(input: string): MonoIconHsv | null {
	const hex = normalizeMonoIconColor(input);
	if (hex == null) return null;

	const r = parseInt(hex.slice(1, 3), 16) / 255;
	const g = parseInt(hex.slice(3, 5), 16) / 255;
	const b = parseInt(hex.slice(5, 7), 16) / 255;
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const d = max - min;

	let h = 0;
	if (d > 0) {
		if (max === r) {
			h = ((g - b) / d) % 6;
		} else if (max === g) {
			h = (b - r) / d + 2;
		} else {
			h = (r - g) / d + 4;
		}
		h *= 60;
		if (h < 0) h += 360;
	}

	return {
		h,
		s: max === 0 ? 0 : d / max,
		v: max,
	};
}

export function hsvToHex(hue: number, saturation: number, value: number): string {
	const h = ((hue % 360) + 360) % 360;
	const s = Math.min(1, Math.max(0, saturation));
	const v = Math.min(1, Math.max(0, value));
	const c = v * s;
	const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
	const m = v - c;

	let r = 0;
	let g = 0;
	let b = 0;
	if (h < 60) {
		r = c;
		g = x;
	} else if (h < 120) {
		r = x;
		g = c;
	} else if (h < 180) {
		g = c;
		b = x;
	} else if (h < 240) {
		g = x;
		b = c;
	} else if (h < 300) {
		r = x;
		b = c;
	} else {
		r = c;
		b = x;
	}

	const channel = (n: number): string => Math.round((n + m) * 255).toString(16).padStart(2, '0');
	return `#${channel(r)}${channel(g)}${channel(b)}`;
}
