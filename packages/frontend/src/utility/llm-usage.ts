/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { numberFormat } from '@/utility/intl-const.js';

export function formatUsageCount(value: string | null | undefined): string {
	if (value == null) return '-';
	try {
		return numberFormat.format(BigInt(value));
	} catch {
		return value;
	}
}

export function currentUsageMonth(): string {
	return new Date().toISOString().slice(0, 7);
}

export function isLlmUsageRetentionShortening(beforeMonths: number, afterMonths: number): boolean {
	return afterMonths > 0 && (beforeMonths === 0 || afterMonths < beforeMonths);
}
