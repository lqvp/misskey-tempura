/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { Inject, Injectable } from '@nestjs/common';
import type { MiMeta } from '@/models/_.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { OpenAiCompatibleLlmService } from '@tempura/backend/core/OpenAiCompatibleLlmService.js';
import { DI } from '@/di-symbols.js';
import { ApiError } from '@/server/api/error.js';

export const meta = {
	tags: ['notes'],

	requireCredential: true,
	requiredRolePolicy: 'canUseGeminiLLMAPI',

	kind: 'read:notes',

	limit: {
		duration: ms('1hour'),
		max: 60,
		minInterval: ms('1sec'),
	},

	errors: {
		llmApiError: {
			message: 'LLM API error: {0}',
			code: 'LLM_API_ERROR',
			id: '9a3c1f0e-6f8e-4b4f-9d1f-5f5d3c7b1a10',
		},

		llmNotEnabled: {
			message: 'Server LLM feature is not enabled',
			code: 'LLM_NOT_ENABLED',
			id: '9a3c1f0e-6f8e-4b4f-9d1f-5f5d3c7b1a11',
		},
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			models: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'object',
					optional: false, nullable: false,
					properties: {
						id: {
							type: 'string',
							optional: false, nullable: false,
						},
						input_modalities: {
							optional: true, nullable: true,
						},
						inputModalities: {
							optional: true, nullable: true,
						},
						modality: {
							optional: true, nullable: true,
						},
						type: {
							optional: true, nullable: true,
						},
						architecture: {
							optional: true, nullable: true,
						},
						capabilities: {
							optional: true, nullable: true,
						},
						context_window: {
							optional: true, nullable: true,
						},
						contextWindow: {
							optional: true, nullable: true,
						},
						max_context_length: {
							optional: true, nullable: true,
						},
						maxContextLength: {
							optional: true, nullable: true,
						},
						context_length: {
							optional: true, nullable: true,
						},
						contextLength: {
							optional: true, nullable: true,
						},
						isServerModel: {
							type: 'boolean',
							optional: true, nullable: false,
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
		baseUrl: { type: 'string', nullable: true },
		apiKey: { type: 'string', nullable: true },
	},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> {
	constructor(
		@Inject(DI.meta)
		private serverSettings: MiMeta,

		private openAiCompatibleLlmService: OpenAiCompatibleLlmService,
	) {
		super(meta, paramDef, async (ps, me) => {
			// 権限チェックは requiredRolePolicy (canUseGeminiLLMAPI) で行われる
			// ユーザー指定パラメータ (ユーザー直指定モード) の場合はサーバー設定の有効状態を参照しない
			const userSpecified = ps.baseUrl != null || ps.apiKey != null;

			if (!userSpecified && !this.serverSettings.serverOpenAIEnabled) {
				throw new ApiError(meta.errors.llmNotEnabled);
			}

			const connectionResolution = this.openAiCompatibleLlmService.resolveConnection({
				serverOpenAIBaseURL: this.serverSettings.serverOpenAIBaseURL,
				serverOpenAIApiKey: this.serverSettings.serverOpenAIApiKey,
			}, {
				baseUrl: ps.baseUrl,
				apiKey: ps.apiKey,
			}, {
				baseUrlCompatibility: 'model-list',
			});
			if (!connectionResolution.ok) {
				throw new ApiError(meta.errors.llmApiError, connectionResolution.errorMessage);
			}
			const connection = connectionResolution.connection;

			try {
				const models = await this.openAiCompatibleLlmService.fetchModelHints(connection);
				const serverModel = this.serverSettings.serverOpenAIModels || 'gpt-4o-mini';
				return {
					models: models.map(model => ({
						...model,
						isServerModel: !userSpecified && model.id === serverModel,
					})),
				};
			} catch (error) {
				const errorMessage = this.openAiCompatibleLlmService.redactErrorMessage(error, connection.apiKey);
				console.error('LLM models API error:', errorMessage);
				throw new ApiError(meta.errors.llmApiError, errorMessage);
			}
		});
	}
}
