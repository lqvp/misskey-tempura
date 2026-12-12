/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ServerLlmGenerationError, ServerLlmGenerationService } from '@/core/ServerLlmGenerationService.js';
import { llmUsagePurposes } from '@/core/LlmUsageService.js';
import { ApiError } from '../../error.js';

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
			id: '7bfbaf47-52fe-42fb-9b13-0626265cef21',
		},

		emptyPrompt: {
			message: 'Prompt is empty.',
			code: 'EMPTY_PROMPT',
			id: 'b27d240a-5fd4-41af-9346-286b22f08eab',
		},

		llmApiError: {
			message: 'LLM API error: {0}',
			code: 'LLM_API_ERROR',
			id: '7767ca48-e402-426e-8583-75091f5337eb',
		},

		llmNotEnabled: {
			message: 'Server LLM feature is not enabled',
			code: 'LLM_NOT_ENABLED',
			id: '58f1cb83-fb0b-47be-9dc8-0cf39ecf44e2',
		},

		destinationMismatch: {
			message: 'Server LLM destination has changed.',
			code: 'LLM_DESTINATION_MISMATCH',
			id: 'b47a1356-514c-4f34-b09d-0f4642f2a7b4',
			httpStatusCode: 409,
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		text: { type: 'string', maxLength: 131072 },
		prompt: { type: 'string', maxLength: 131072 },
		baseUrl: { type: 'string', nullable: true },
		apiKey: { type: 'string', nullable: true },
		model: { type: 'string', nullable: true, maxLength: 512 },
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
export default class extends Endpoint<typeof meta, typeof paramDef> {
	constructor(
		private serverLlmGenerationService: ServerLlmGenerationService,
	) {
		super(meta, paramDef, async (ps, me, _token, _file, _cleanup, _ip, _headers, signal) => {
			if (ps.text == null || ps.text === '') {
				throw new ApiError(meta.errors.emptyText);
			}
			if (ps.prompt == null || ps.prompt === '') {
				throw new ApiError(meta.errors.emptyPrompt);
			}

			try {
				const generated = await this.serverLlmGenerationService.generate({
					userId: me.id,
					purpose: ps.purpose ?? 'other',
					text: ps.text,
					prompt: ps.prompt,
					baseUrl: ps.baseUrl,
					apiKey: ps.apiKey,
					model: ps.model,
					expectedDestinationId: ps.expectedDestinationId,
					fileUris: ps.fileUris,
					signal,
				});
				return generated.response;
			} catch (error) {
				if (error instanceof ServerLlmGenerationError) {
					if (error.code === 'LLM_NOT_ENABLED') throw new ApiError(meta.errors.llmNotEnabled);
					if (error.code === 'LLM_DESTINATION_MISMATCH') throw new ApiError(meta.errors.destinationMismatch);
					if (error.code === 'ABORTED') throw error;
					console.error('LLM API error:', error.message);
					throw new ApiError(meta.errors.llmApiError, error.message);
				}
				throw error;
			}
		});
	}
}
