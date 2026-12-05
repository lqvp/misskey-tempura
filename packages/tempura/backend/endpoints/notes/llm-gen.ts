/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { Inject, Injectable } from '@nestjs/common';
import type { MiMeta } from '@/models/_.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { OpenAiCompatibleLlmService, parseOpenAiCompatibleLlmExtraParamsJson } from '@tempura/backend/core/OpenAiCompatibleLlmService.js';
import { LlmUsageService, emptyLlmUsageTokens, extractLlmUsageTokens, llmUsagePurposes } from '@tempura/backend/core/LlmUsageService.js';
import { computeServerOpenAIDestinationId } from '@/core/entities/MetaEntityService.js';
import { DI } from '@/di-symbols.js';
import { StatusError } from '@/misc/status-error.js';
import { ApiError } from '@/server/api/error.js';

export const meta = {
	tags: ['notes'],

	requireCredential: true,
	requiredRolePolicy: 'canUseGeminiLLMAPI',

	kind: 'write:notes',

	limit: {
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

/**
 * 上流の OpenAI 互換 API への 1 回の送信あたりのタイムアウト
 *
 * クライアント直指定モードの予算 (LLM_REQUEST_TIMEOUT_MS = 120 秒) より短くしない。
 * HttpRequestService はこの値を AbortController の abort に使うため、生成が終わる前に
 * 打ち切るとプロバイダには生成・課金をさせたまま利用者にはエラーを返すことになる。
 * 長いタイムラインの TL ダイジェスト要約は低速なモデルでは 30 秒を超えるため、
 * 旧値 (30 秒) は直指定モードより不利なだけだった。
 * サーバーモードはクライアント側にタイムアウトが無い (中止は利用者のキャンセルのみ)。
 *
 * 画像フォールバックで最大 2 回送信しうるため、合計は最大 240 秒になる。
 * 現在のところ両モードとも 240 秒を超えた時点でクライアントが打ち切る経路は無い。
 */
const LLM_UPSTREAM_TIMEOUT_MS = 120_000;

/**
 * 画像付きの送信が入力エラーで拒否されたときに本文だけで送り直すまでの猶予
 *
 * 400/422 は推論前の拒否なので通常は二重課金にならないが、全く同じ結果になる
 * 再送 (コンテキスト長超過・モデレーション・不正なリクエスト等) に最大 120 秒
 * 費やさないよう、再送は短いタイムアウトで諦める。
 */
const LLM_UPSTREAM_RETRY_TIMEOUT_MS = 60_000;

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

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
	if (signal?.aborted && err === signal.reason) return true;
	if (err instanceof Error && err.name === 'AbortError') return true;
	if (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') return true;
	return false;
}

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> {
	constructor(
		@Inject(DI.meta)
		private serverSettings: MiMeta,

		private openAiCompatibleLlmService: OpenAiCompatibleLlmService,
		private llmUsageService: LlmUsageService,
	) {
		super(meta, paramDef, async (ps, me, _token, _file, _cleanup, _ip, _headers, signal) => {
			// 権限チェックは requiredRolePolicy (canUseGeminiLLMAPI) で行われる
			if (ps.text == null || ps.text === '') {
				throw new ApiError(meta.errors.emptyText);
			}

			if (ps.prompt == null || ps.prompt === '') {
				throw new ApiError(meta.errors.emptyPrompt);
			}

			// metaUpdated による並行書き換えで検証時と送出時の設定が食い違わないよう、同期的にスナップショットする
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

			// ユーザー指定パラメータ (ユーザー直指定モード) の場合はサーバー設定の有効状態を参照しない
			const userSpecified = ps.baseUrl != null || ps.apiKey != null;

			if (!userSpecified && !serverOpenAIEnabled) {
				throw new ApiError(meta.errors.llmNotEnabled);
			}

			if (ps.expectedDestinationId != null) {
				const currentDestinationId = userSpecified
					? null
					: computeServerOpenAIDestinationId({
						serverOpenAIEnabled,
						serverOpenAIBaseURL,
						serverOpenAIDestinationKey,
					});
				if (currentDestinationId == null || currentDestinationId !== ps.expectedDestinationId) {
					throw new ApiError(meta.errors.destinationMismatch);
				}
			}

			const connectionResolution = this.openAiCompatibleLlmService.resolveConnection({
				serverOpenAIBaseURL,
				serverOpenAIApiKey,
			}, {
				baseUrl: ps.baseUrl,
				apiKey: ps.apiKey,
			});
			if (!connectionResolution.ok) {
				throw new ApiError(meta.errors.llmApiError, connectionResolution.errorMessage);
			}
			const connection = connectionResolution.connection;
			const apiKey = connection.apiKey;
			const model = ps.model || serverOpenAIModels || 'gpt-4o-mini';
			const recordsServerUsage = !connection.userSpecified;
			let generationParams: Record<string, unknown> | undefined;
			if (recordsServerUsage) {
				const extraParams = parseOpenAiCompatibleLlmExtraParamsJson(serverOpenAIExtraParams);
				if (!extraParams.ok) {
					throw new ApiError(meta.errors.llmApiError, `serverOpenAIExtraParams is invalid: ${extraParams.reason}`);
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
			let succeeded = false;
			let usage = emptyLlmUsageTokens();

			const textContent = { type: 'text', text: ps.text };
			// 画像は最大4件まで (API 直叩きに対するサーバー側の上限)
			const imageContents = (ps.fileUris ?? []).slice(0, 4).map(fileUri => ({
				type: 'image_url',
				image_url: { url: fileUri },
			}));

			const throwIfAborted = () => {
				if (signal?.aborted) {
					throw signal.reason ?? new DOMException('Aborted', 'AbortError');
				}
			};

			// タイムアウトは呼び出しごとに独立させる (再送に前回の残り時間を引き継がない)
			const send = async (content: string | unknown[], timeout: number = LLM_UPSTREAM_TIMEOUT_MS) => {
				throwIfAborted();
				upstreamAttempted = true;
				return await this.openAiCompatibleLlmService.sendChatCompletion(connection, {
					model,
					prompt: ps.prompt,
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
				const response = await send(imageContents.length > 0 ? [textContent, ...imageContents] : ps.text);
				if (response.ok) {
					const responseBody = await response.json();
					succeeded = true;
					usage = extractLlmUsageTokens(responseBody);
					return responseBody;
				}
				disposeUnusedBody(response);

				// クライアントは使われるモデルが画像に対応しているか分からずに画像を付けてくる。
				// 画像非対応を示すエラーの形式はプロバイダーごとに異なり判別できないため、
				// 入力エラーで拒否されたら本文だけで送り直す (画像と無関係な入力エラーなら再送も失敗する)
				//
				// 課金について: 400/422 は入力の検証で拒否された応答であり、プロバイダが推論を
				// 実行する前の段階で返るため、再送しても生成分の二重課金にはならない
				// (推論後に課金される 5xx では再送しない)。ただし画像と無関係な入力エラー
				// (コンテキスト長超過・モデレーション等) でも必ず 1 回は再送するので、
				// その経路で余計に待たせないよう再送は短いタイムアウトで打ち切る。
				if (imageContents.length > 0 && (response.status === 400 || response.status === 422)) {
					throwIfAborted();
					const retried = await send(ps.text, LLM_UPSTREAM_RETRY_TIMEOUT_MS);
					if (retried.ok) {
						const responseBody = await retried.json();
						succeeded = true;
						usage = extractLlmUsageTokens(responseBody);
						return responseBody;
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
				// 念のため、メッセージにキーが含まれていたら隠してから記録・返却する
				const errorMessage = this.openAiCompatibleLlmService.redactErrorMessage(error, apiKey);
				console.error('LLM API error:', errorMessage);
				throw new ApiError(meta.errors.llmApiError, errorMessage);
			} finally {
				if (recordsServerUsage && upstreamAttempted) {
					this.llmUsageService.recordInBackground({
						userId: me.id,
						purpose: ps.purpose ?? 'other',
						model,
						success: succeeded,
						usage,
					});
				}
			}
		});
	}
}
