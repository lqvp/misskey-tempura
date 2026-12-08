/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { LlmJobService, LlmJobServiceError } from '@/core/LlmJobService.js';
import { ApiError } from '../../../error.js';

export const meta = {
	tags: ['notes'],

	requireCredential: true,
	requiredRolePolicy: 'canUseGeminiLLMAPI',

	kind: 'write:notes',

	limit: {
		duration: ms('1hour'),
		max: 60,
		minInterval: ms('1sec'),
	},

	errors: {
		noSuchJob: {
			message: 'No such job.',
			code: 'NO_SUCH_LLM_JOB',
			id: '610cbb4d-f98e-4b1a-988f-63b3d9657b48',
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
			try {
				const job = await this.llmJobService.cancel(me.id, ps.jobId);
				return { job: this.llmJobService.pack(job, { includeResult: false }) };
			} catch (error) {
				if (error instanceof LlmJobServiceError && error.code === 'NO_SUCH_JOB') {
					throw new ApiError(meta.errors.noSuchJob);
				}
				throw error;
			}
		});
	}
}
