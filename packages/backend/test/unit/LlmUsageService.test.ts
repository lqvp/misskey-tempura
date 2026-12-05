/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { extractLlmUsageTokens, llmUsageMonthRange, llmUsageRetentionCutoff } from '@tempura/backend/core/LlmUsageService.js';

describe('LlmUsageService', () => {
	describe('extractLlmUsageTokens', () => {
		test('extracts OpenAI-compatible usage counters without reading generated content', () => {
			expect(extractLlmUsageTokens({
				choices: [{ message: { content: 'must not be used' } }],
				usage: {
					prompt_tokens: 10,
					completion_tokens: 20,
					total_tokens: 30,
					prompt_tokens_details: { cached_tokens: 4 },
					completion_tokens_details: { reasoning_tokens: 5 },
				},
			})).toEqual({
				input: 10,
				output: 20,
				thinking: 5,
				cached: 4,
				total: 30,
			});
		});

		test('accepts input/output aliases and rejects invalid values', () => {
			expect(extractLlmUsageTokens({
				usage: {
					input_tokens: 1,
					output_tokens: 2,
					total_tokens: -1,
				},
			})).toEqual({
				input: 1,
				output: 2,
				thinking: null,
				cached: null,
				total: null,
			});
		});
	});

	test('calculates UTC month ranges', () => {
		expect(llmUsageMonthRange(2025, 1)).toEqual({ start: '2025-01-01', end: '2025-02-01' });
		expect(llmUsageMonthRange(2025, 12)).toEqual({ start: '2025-12-01', end: '2026-01-01' });
	});

	test('calculates retention cutoffs inclusively by month', () => {
		const now = new Date('2026-03-15T12:00:00Z');
		expect(llmUsageRetentionCutoff(now, 12)).toBe('2025-04-01');
		expect(llmUsageRetentionCutoff(now, 1)).toBe('2026-03-01');
		expect(llmUsageRetentionCutoff(now, 0)).toBeNull();
	});
});
