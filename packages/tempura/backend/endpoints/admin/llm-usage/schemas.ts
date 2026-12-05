/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const decimal = { type: 'string', optional: false, nullable: false } as const;
const tokenMetric = {
	type: 'object',
	optional: false, nullable: false,
	properties: {
		value: { type: 'string', optional: false, nullable: true },
		samples: decimal,
	},
} as const;

export const usageCountersSchema = {
	type: 'object',
	optional: false, nullable: false,
	properties: {
		requests: decimal,
		successes: decimal,
		failures: decimal,
		tokens: {
			type: 'object',
			optional: false, nullable: false,
			properties: {
				input: tokenMetric,
				output: tokenMetric,
				thinking: tokenMetric,
				cached: tokenMetric,
				total: tokenMetric,
			},
		},
	},
} as const;
