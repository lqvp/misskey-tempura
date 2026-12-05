/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * LLM 機能の公開窓口。
 *
 * 実装は責務ごとに `./llm/` 配下へ分離し、このモジュールは既存の import 契約
 * (`@tempura/frontend/utility/tempura-script/llm.js`) を維持するための facade とする。
 */

export type { GenerateLLMOptions, LLMDestination, LLMResponse, LlmUsagePurpose } from '@tempura/frontend/utility/tempura-script/llm/types.js';
export type { LLMAttemptOutcome, LLMRetryPolicy } from '@tempura/frontend/utility/tempura-script/llm/retry.js';
export {
	LLM_MAX_ATTEMPTS,
	computeLLMRetryDelay,
	parseRetryAfterMs,
	requestWithRetry,
	shouldRetryLLMStatus,
} from '@tempura/frontend/utility/tempura-script/llm/retry.js';
export {
	classifyFetchResponse,
	computeLLMDestination,
	resolveLLMDestination,
} from '@tempura/frontend/utility/tempura-script/llm/transport.js';
export type { LLMModelInfo } from '@tempura/frontend/utility/tempura-script/llm/model-cache.js';
export {
	detectImageInputSupport,
	fetchAvailableModels,
	toModelInfos,
} from '@tempura/frontend/utility/tempura-script/llm/model-cache.js';
export { wrapUserData } from '@tempura/frontend/utility/tempura-script/llm/generation.js';
export { generateLLMResponse } from '@tempura/frontend/utility/tempura-script/llm/usecase.js';
