/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { LlmUsageService } from '@tempura/backend/core/LlmUsageService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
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
			hasMore: { type: 'boolean', optional: false, nullable: false },
			items: {
				type: 'array', optional: false, nullable: false,
				items: {
					type: 'object', optional: false, nullable: false,
					properties: {
						userId: { type: 'string', optional: false, nullable: false },
						user: { type: 'object', optional: false, nullable: true, ref: 'UserLite' },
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
		sort: { type: 'string', enum: ['requests', 'totalTokens'], default: 'totalTokens' },
		offset: { type: 'integer', minimum: 0, default: 0 },
		limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
	},
	required: ['year', 'month'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private llmUsageService: LlmUsageService,
		private userEntityService: UserEntityService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const result = await this.llmUsageService.readUsers({
				year: ps.year,
				month: ps.month,
				sort: ps.sort,
				offset: ps.offset,
				limit: ps.limit,
			});
			const packedUsers = await this.userEntityService.packMany(result.items.map(item => item.userId), me, { schema: 'UserLite' });
			const usersById = new Map(packedUsers.map(user => [user.id, user]));

			return {
				hasMore: result.hasMore,
				items: result.items.map(item => ({
					userId: item.userId,
					user: usersById.get(item.userId) ?? null,
					counters: item.counters,
				})),
			};
		});
	}
}
