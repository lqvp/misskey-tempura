/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import type { MiMeta } from '@/models/_.js';
import { OpenAiCompatibleLlmService, parseOpenAiCompatibleLlmExtraParamsJson } from '@/core/OpenAiCompatibleLlmService.js';
import { LlmUsageService, emptyLlmUsageTokens, extractLlmUsageTokens, type LlmUsagePurpose } from '@/core/LlmUsageService.js';
import { computeServerOpenAIDestinationId } from '@/core/entities/MetaEntityService.js';
import { DI } from '@/di-symbols.js';
import { StatusError } from '@/misc/status-error.js';

const LLM_UPSTREAM_TIMEOUT_MS = 120_000;
const LLM_UPSTREAM_RETRY_TIMEOUT_MS = 60_000;

export type ServerLlmGenerationResult = {
	response: Record<string, any>;
	model: string;
};

export class ServerLlmGenerationError extends Error {
	constructor(
		message: string,
		public readonly code: 'LLM_NOT_ENABLED' | 'LLM_DESTINATION_MISMATCH' | 'LLM_API_ERROR' | 'ABORTED',
		public readonly upstreamOutcome: 'notSent' | 'sentOrUnknown' | 'succeeded',
		public readonly statusCode?: number,
	) {
		super(message);
		this.name = 'ServerLlmGenerationError';
	}
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
	if (signal?.aborted && err === signal.reason) return true;
	if (err instanceof Error && err.name === 'AbortError') return true;
	if (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') return true;
	return false;
}

@Injectable()
export class ServerLlmGenerationService {
	constructor(
		@Inject(DI.meta)
		private serverSettings: MiMeta,

		private openAiCompatibleLlmService: OpenAiCompatibleLlmService,
		private llmUsageService: LlmUsageService,
	) {}

	public async generate(args: {
		userId: string;
		purpose: LlmUsagePurpose;
		text: string;
		prompt: string;
		fileUris?: string[] | null;
		baseUrl?: string | null;
		apiKey?: string | null;
		model?: string | null;
		expectedDestinationId?: string | null;
		signal?: AbortSignal;
	}): Promise<ServerLlmGenerationResult> {
		const {
			serverOpenAIEnabled,
			serverOpenAIBaseURL,
			serverOpenAIDestinationKey,
			serverOpenAIApiKey,
			serverOpenAIModels,
			serverOpenAITemperature,
			serverOpenAIMaxTokens,
			serverOpenAITopP,
			serverOpenAIReasoningEffort,
			serverOpenAIExtraParams,
		} = this.serverSettings;

		const userSpecified = args.baseUrl != null || args.apiKey != null;

		if (!userSpecified && !serverOpenAIEnabled) {
			throw new ServerLlmGenerationError('Server LLM feature is not enabled', 'LLM_NOT_ENABLED', 'notSent');
		}

		if (args.expectedDestinationId != null) {
			const currentDestinationId = userSpecified
				? null
				: computeServerOpenAIDestinationId({
					serverOpenAIEnabled,
					serverOpenAIBaseURL,
					serverOpenAIDestinationKey,
				});
			if (currentDestinationId == null || currentDestinationId !== args.expectedDestinationId) {
				throw new ServerLlmGenerationError('Server LLM destination has changed.', 'LLM_DESTINATION_MISMATCH', 'notSent');
			}
		}

		const connectionResolution = this.openAiCompatibleLlmService.resolveConnection({
			serverOpenAIBaseURL,
			serverOpenAIApiKey,
		}, {
			baseUrl: args.baseUrl,
			apiKey: args.apiKey,
		});
		if (!connectionResolution.ok) {
			throw new ServerLlmGenerationError(connectionResolution.errorMessage, 'LLM_API_ERROR', 'notSent');
		}
		const connection = connectionResolution.connection;
		const apiKey = connection.apiKey;
		const recordsServerUsage = !connection.userSpecified;
		// サーバーの API キーで実行する場合はユーザー指定のモデルを許可しない。
		// 許可すると管理者のキーで任意の高額モデルを呼び出せてしまう。
		// モデルの上書きはユーザー自身の接続 (baseUrl/apiKey 指定) のときだけ有効。
		const model = recordsServerUsage
			? (serverOpenAIModels || 'gpt-4o-mini')
			: (args.model || serverOpenAIModels || 'gpt-4o-mini');

		let generationParams: Record<string, unknown> | undefined;
		if (recordsServerUsage) {
			const extraParams = parseOpenAiCompatibleLlmExtraParamsJson(serverOpenAIExtraParams);
			if (!extraParams.ok) {
				throw new ServerLlmGenerationError(`serverOpenAIExtraParams is invalid: ${extraParams.reason}`, 'LLM_API_ERROR', 'notSent');
			}
			generationParams = {
				...(serverOpenAITemperature != null && Number.isFinite(serverOpenAITemperature) ? { temperature: serverOpenAITemperature } : {}),
				...(serverOpenAIMaxTokens != null && Number.isFinite(serverOpenAIMaxTokens) && serverOpenAIMaxTokens > 0 ? { max_tokens: Math.floor(serverOpenAIMaxTokens) } : {}),
				...(serverOpenAITopP != null && Number.isFinite(serverOpenAITopP) ? { top_p: serverOpenAITopP } : {}),
				...(serverOpenAIReasoningEffort != null && serverOpenAIReasoningEffort.trim() !== '' ? { reasoning_effort: serverOpenAIReasoningEffort.trim() } : {}),
				...extraParams.params,
			};
		}

		let upstreamAttempted = false;
		let upstreamOutcome: 'notSent' | 'sentOrUnknown' | 'succeeded' = 'notSent';
		let succeeded = false;
		let usage = emptyLlmUsageTokens();

		const textContent = { type: 'text', text: args.text };
		const imageContents = (args.fileUris ?? []).slice(0, 4).map(fileUri => ({
			type: 'image_url',
			image_url: { url: fileUri },
		}));

		const signal = args.signal;
		const throwIfAborted = () => {
			if (signal?.aborted) {
				throw signal.reason ?? new DOMException('Aborted', 'AbortError');
			}
		};

		const send = async (content: string | unknown[], timeout: number = LLM_UPSTREAM_TIMEOUT_MS) => {
			throwIfAborted();
			upstreamAttempted = true;
			upstreamOutcome = 'sentOrUnknown';
			return await this.openAiCompatibleLlmService.sendChatCompletion(connection, {
				model,
				prompt: args.prompt,
				content,
				params: generationParams,
				timeout,
				signal,
			});
		};
		const toStatusError = (response: Awaited<ReturnType<typeof send>>) => new StatusError(`${response.status} ${response.statusText}`, response.status, response.statusText);
		const disposeUnusedBody = (response: Awaited<ReturnType<typeof send>>) => {
			this.openAiCompatibleLlmService.disposeUnusedBody(response);
		};

		try {
			throwIfAborted();
			const response = await send(imageContents.length > 0 ? [textContent, ...imageContents] : args.text);
			if (response.ok) {
				const responseBody = await response.json() as Record<string, any>;
				succeeded = true;
				upstreamOutcome = 'succeeded';
				usage = extractLlmUsageTokens(responseBody);
				return { response: responseBody, model };
			}
			disposeUnusedBody(response);

			if (imageContents.length > 0 && (response.status === 400 || response.status === 422)) {
				throwIfAborted();
				const retried = await send(args.text, LLM_UPSTREAM_RETRY_TIMEOUT_MS);
				if (retried.ok) {
					const responseBody = await retried.json() as Record<string, any>;
					succeeded = true;
					upstreamOutcome = 'succeeded';
					usage = extractLlmUsageTokens(responseBody);
					return { response: responseBody, model };
				}
				disposeUnusedBody(retried);
				throwIfAborted();
				throw toStatusError(retried);
			}
			throwIfAborted();
			throw toStatusError(response);
		} catch (error) {
			if (signal?.aborted && isAbortError(error, signal)) {
				throw error;
			}
			const errorMessage = this.openAiCompatibleLlmService.redactErrorMessage(error, apiKey);
			const statusCode = error instanceof StatusError ? error.statusCode : undefined;
			throw new ServerLlmGenerationError(errorMessage, 'LLM_API_ERROR', upstreamOutcome, statusCode);
		} finally {
			if (recordsServerUsage && upstreamAttempted) {
				this.llmUsageService.recordInBackground({
					userId: args.userId,
					purpose: args.purpose,
					model,
					success: succeeded,
					usage,
				});
			}
		}
	}
}
