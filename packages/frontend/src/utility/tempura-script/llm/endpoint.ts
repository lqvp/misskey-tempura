/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';

export function normalizeOpenaiBaseUrl(value: unknown): string {
	const raw = typeof value === 'string' ? value.trim() : '';
	return (raw || DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, '');
}

export function sameOpenaiBaseUrl(a: unknown, b: unknown): boolean {
	return normalizeOpenaiBaseUrl(a) === normalizeOpenaiBaseUrl(b);
}
