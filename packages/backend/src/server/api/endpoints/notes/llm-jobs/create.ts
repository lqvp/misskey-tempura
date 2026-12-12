/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { LlmJobService, LlmJobServiceError } from '@/core/LlmJobService.js';
import { llmUsagePurposes } from '@/core/LlmUsageService.js';
import { ApiError } from '../../../error.js';

export const meta = {
	tags: ['notes'],

	requireCredential: true,
	requiredRolePolicy: 'canUseGeminiLLMAPI',

	kind: 'write:notes',

	limit: {
		key: 'notes-llm-generation',
		duration: ms('1hour'),
		max: 30,
		minInterval: ms('10sec'),
	},

	errors: {
		emptyText: {
			message: 'Text is empty.',
			code: 'EMPTY_TEXT',
			id: '3db399ea-80a8-4c00-829d-07670bb1390c',
		},
		emptyPrompt: {
			message: 'Prompt is empty.',
			code: 'EMPTY_PROMPT',
			id: 'e1458745-4d6d-415b-8214-af14eee900cc',
		},
		llmNotEnabled: {
			message: 'Server LLM feature is not enabled',
			code: 'LLM_NOT_ENABLED',
			id: '4ec9eb0a-b676-427d-915a-5f4dd69c3efc',
		},
		destinationMismatch: {
			message: 'Server LLM destination has changed.',
			code: 'LLM_DESTINATION_MISMATCH',
			id: '43634572-944c-4810-9ccc-9fad53680077',
			httpStatusCode: 409,
		},
		accountDeleted: {
			message: 'Account is being deleted.',
			code: 'ACCOUNT_DELETED',
			id: 'f038079b-d959-4f6c-9800-bf86d017fef0',
			httpStatusCode: 403,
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
		text: { type: 'string', maxLength: 131072 },
		prompt: { type: 'string', maxLength: 131072 },
		purpose: { type: 'string', enum: llmUsagePurposes, default: 'other' },
		expectedDestinationId: { type: 'string', nullable: true, maxLength: 64 },
		fileUris: {
			type: 'array',
			nullable: true,
			items: { type: 'string' },
			maxItems: 4,
		},
	},
	required: ['text', 'prompt'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private llmJobService: LlmJobService,
	) {
		super(meta, paramDef, async (ps, me) => {
			try {
				const job = await this.llmJobService.create(me, {
					text: ps.text,
					prompt: ps.prompt,
					purpose: ps.purpose ?? 'other',
					expectedDestinationId: ps.expectedDestinationId,
					fileUris: ps.fileUris,
				});
				return { job: this.llmJobService.pack(job) };
			} catch (error) {
				if (error instanceof LlmJobServiceError) {
					if (error.code === 'EMPTY_TEXT') throw new ApiError(meta.errors.emptyText);
					if (error.code === 'EMPTY_PROMPT') throw new ApiError(meta.errors.emptyPrompt);
					if (error.code === 'LLM_NOT_ENABLED') throw new ApiError(meta.errors.llmNotEnabled);
					if (error.code === 'LLM_DESTINATION_MISMATCH') throw new ApiError(meta.errors.destinationMismatch);
					if (error.code === 'ACCOUNT_DELETED') throw new ApiError(meta.errors.accountDeleted);
				}
				throw error;
			}
		});
	}
}
