/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { isLlmUsageRetentionShortening } from '@tempura/frontend/utility/llm-usage.js';

describe('llm-usage', () => {
	test('保存期間の短縮だけを判定する', () => {
		expect(isLlmUsageRetentionShortening(12, 6)).toBe(true);
		expect(isLlmUsageRetentionShortening(0, 12)).toBe(true);
		expect(isLlmUsageRetentionShortening(12, 0)).toBe(false);
		expect(isLlmUsageRetentionShortening(6, 12)).toBe(false);
		expect(isLlmUsageRetentionShortening(0, 0)).toBe(false);
	});
});
