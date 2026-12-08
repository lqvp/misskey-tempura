/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { LlmJobService } from '@/core/LlmJobService.js';
import { ApiError } from '../../../error.js';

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

	errors: {
		noSuchJob: {
			message: 'No such job.',
			code: 'NO_SUCH_LLM_JOB',
			id: 'aa0cc54d-2c87-4c8e-beb5-33eedefaa8af',
		},
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			job: {
				type: 'object',
				ref: 'LlmJob',
				optional: false, nullable: false,
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		jobId: { type: 'string', format: 'misskey:id' },
	},
	required: ['jobId'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private llmJobService: LlmJobService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const job = await this.llmJobService.getOwnedJob(me.id, ps.jobId);
			if (job == null) throw new ApiError(meta.errors.noSuchJob);
			const unexpired = await this.llmJobService.expireIfNeeded(job);
			return { job: this.llmJobService.pack(unexpired) };
		});
	}
}
