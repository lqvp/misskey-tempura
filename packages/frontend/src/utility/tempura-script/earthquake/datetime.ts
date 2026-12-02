/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * Wolfx/P2P系の `YYYY/MM/DD HH:mm:ss` は JST だがタイムゾーンを持たない。
 * `new Date()` に直接渡すと実行環境のローカル時刻として解釈されるため、
 * 明示的に +09:00 として解釈する。ISO/RFC3339 形式はそのまま扱う。
 */
export function parseJSTDateTime(value: string): Date {
	if (!value) return new Date(Number.NaN);

	if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(value)) {
		return new Date(value);
	}

	const match = value.match(/^(\d{4})[/-](\d{2})[/-](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/);
	if (!match) return new Date(value);

	const [, year, month, day, hour, minute, second = '00', fraction = ''] = match;
	const millis = fraction.padEnd(3, '0');
	return new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}.${millis}+09:00`);
}

export function formatJSTTime(value: string): string {
	const date = parseJSTDateTime(value);
	if (Number.isNaN(date.getTime())) return '不明';
	return date.toLocaleTimeString('ja-JP', { timeZone: 'Asia/Tokyo' });
}

export function formatJSTDateTimeMinutes(value: string): string {
	const date = parseJSTDateTime(value);
	if (Number.isNaN(date.getTime())) return value;

	const parts = new Intl.DateTimeFormat('ja-JP', {
		timeZone: 'Asia/Tokyo',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		hour12: false,
	}).formatToParts(date);
	const get = (type: string) => parts.find(part => part.type === type)?.value ?? '';
	return `${get('year')}/${get('month')}/${get('day')} ${get('hour')}:${get('minute')}`;
}
