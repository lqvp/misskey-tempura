/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ReactionStatsCacheService } from '@tempura/backend/core/ReactionStatsCacheService.js';

export const meta = {
	tags: ['meta'],

	description: 'Get reaction statistics for the current user or the entire instance.',

	requireCredential: true,
	kind: 'read:reactions',

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			scope: {
				type: 'string',
				enum: ['user', 'site'],
				optional: false, nullable: false,
			},
			generatedAt: {
				type: 'string',
				optional: false, nullable: false,
			},
			totalCount: {
				type: 'integer',
				optional: false, nullable: false,
			},
			uniqueCount: {
				type: 'integer',
				optional: false, nullable: false,
			},
			hiddenTypesCount: {
				type: 'integer',
				optional: false, nullable: false,
			},
			items: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'object',
					optional: false, nullable: false,
					properties: {
						rank: {
							type: 'integer',
							optional: false, nullable: false,
						},
						reaction: {
							type: 'string',
							optional: false, nullable: false,
						},
						count: {
							type: 'integer',
							optional: false, nullable: false,
						},
						percentage: {
							type: 'number',
							optional: false, nullable: false,
						},
					},
				},
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		scope: { type: 'string', enum: ['user', 'site'], default: 'user' },
		limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
		offset: { type: 'integer', minimum: 0, default: 0 },
	},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private reactionStatsCache: ReactionStatsCacheService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const snapshot = ps.scope === 'site'
				? await this.reactionStatsCache.fetchSite()
				: await this.reactionStatsCache.fetchUser(me.id);
			const items = snapshot.items.slice(ps.offset, ps.offset + ps.limit);

			return {
				scope: ps.scope,
				generatedAt: snapshot.generatedAt,
				totalCount: snapshot.totalCount,
				uniqueCount: snapshot.uniqueCount,
				hiddenTypesCount: Math.max(snapshot.uniqueCount - ps.offset - items.length, 0),
				items,
			};
		});
	}
}
