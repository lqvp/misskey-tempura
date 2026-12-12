/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { LlmJobService } from '@/core/LlmJobService.js';

export const meta = {
	tags: ['notes'],

	requireCredential: true,
	requiredRolePolicy: 'canUseGeminiLLMAPI',

	kind: 'read:notes',

	limit: {
		duration: ms('1hour'),
		max: 120,
		minInterval: ms('1sec'),
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			jobs: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'object',
					ref: 'LlmJob',
					optional: false, nullable: false,
				},
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
	},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private llmJobService: LlmJobService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const jobs = await this.llmJobService.listOwnedJobs(me.id, ps.limit);
			const unexpired = await Promise.all(jobs.map(job => this.llmJobService.expireIfNeeded(job)));
			return { jobs: unexpired.map(job => this.llmJobService.pack(job)) };
		});
	}
}
