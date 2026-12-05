/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { LlmUsageService } from '@tempura/backend/core/LlmUsageService.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { usageCountersSchema } from '@tempura/backend/endpoints/admin/llm-usage/schemas.js';

export const meta = {
	tags: ['admin'],
	requireCredential: true,
	requireAdmin: true,
	kind: 'read:admin:llm-usage',

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			year: { type: 'integer', optional: false, nullable: false },
			month: { type: 'integer', optional: false, nullable: false },
			timezone: { type: 'string', enum: ['UTC'], optional: false, nullable: false },
			startedAt: { type: 'string', format: 'date-time', optional: false, nullable: false },
			retentionMonths: { type: 'integer', optional: false, nullable: false },
			summary: usageCountersSchema,
			uniqueUsers: { type: 'string', optional: false, nullable: false },
			daily: {
				type: 'array', optional: false, nullable: false,
				items: {
					type: 'object', optional: false, nullable: false,
					properties: {
						date: { type: 'string', optional: false, nullable: false },
						counters: usageCountersSchema,
					},
				},
			},
			byPurpose: {
				type: 'array', optional: false, nullable: false,
				items: {
					type: 'object', optional: false, nullable: false,
					properties: {
						purpose: { type: 'string', optional: false, nullable: false },
						counters: usageCountersSchema,
					},
				},
			},
			byModel: {
				type: 'array', optional: false, nullable: false,
				items: {
					type: 'object', optional: false, nullable: false,
					properties: {
						model: { type: 'string', optional: false, nullable: false },
						counters: usageCountersSchema,
					},
				},
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		year: { type: 'integer', minimum: 1, maximum: 9998 },
		month: { type: 'integer', minimum: 1, maximum: 12 },
	},
	required: ['year', 'month'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private llmUsageService: LlmUsageService,
	) {
		super(meta, paramDef, async (ps) => {
			return await this.llmUsageService.readMonth(ps.year, ps.month);
		});
	}
}
