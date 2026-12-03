/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * LLM 機能の公開窓口。
 *
 * 実装は責務ごとに `./llm/` 配下へ分離し、このモジュールは既存の import 契約
 * (`@/utility/tempura-script/llm.js`) を維持するための facade とする。
 */

export type { GenerateLLMOptions, LLMDestination, LLMResponse, LlmUsagePurpose } from './llm/types.js';
export type { LLMAttemptOutcome, LLMRetryPolicy } from './llm/retry.js';
export {
	LLM_MAX_ATTEMPTS,
	computeLLMRetryDelay,
	parseRetryAfterMs,
	requestWithRetry,
	shouldRetryLLMStatus,
} from './llm/retry.js';
export {
	classifyFetchResponse,
	computeLLMDestination,
	resolveLLMDestination,
} from './llm/transport.js';
export type { LLMModelInfo } from './llm/model-cache.js';
export {
	detectImageInputSupport,
	fetchAvailableModels,
	toModelInfos,
} from './llm/model-cache.js';
export { wrapUserData } from './llm/generation.js';
export { generateLLMResponse } from './llm/usecase.js';
