/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const JST = 'Asia/Tokyo';

/** Wolfx/P2P系のタイムゾーンを持たない日時を JST として解釈する。ISO/RFC3339 はそのまま扱う。 */
export function parseJSTDateTime(value: string): Date {
	if (!value) return new Date(Number.NaN);
	if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(value)) return new Date(value);

	const match = value.match(/^(\d{4})[/-](\d{2})[/-](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/);
	if (!match) return new Date(value);

	const [, year, month, day, hour, minute, second = '00', fraction = ''] = match;
	return new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}.${fraction.padEnd(3, '0')}+09:00`);
}

export function formatJSTTime(value: string): string {
	const date = parseJSTDateTime(value);
	if (Number.isNaN(date.getTime())) return '不明';
	return date.toLocaleTimeString('ja-JP', { timeZone: JST });
}

export function formatJSTDateTimeMinutes(value: string): string {
	const date = parseJSTDateTime(value);
	if (Number.isNaN(date.getTime())) return value;

	const parts = new Intl.DateTimeFormat('ja-JP', {
		timeZone: JST,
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
