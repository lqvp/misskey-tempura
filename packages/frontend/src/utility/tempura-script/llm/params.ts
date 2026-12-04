/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type LlmExtraParams = Record<string, unknown>;

export type LlmExtraParamsParseResult =
	| { ok: true; params: LlmExtraParams }
	| { ok: false; reason: 'invalidJson' | 'notObject' | 'reservedKey' };

/** 送信内容や応答形式を壊すため、追加パラメータでは上書きさせないキー */
export const reservedLlmRequestParamKeys = ['model', 'messages', 'stream'] as const;

export function parseLlmExtraParamsJson(json: string | null | undefined): LlmExtraParamsParseResult {
	if (json == null || json.trim() === '') return { ok: true, params: {} };
	let parsed: unknown;
	try {
		parsed = JSON.parse(json);
	} catch {
		return { ok: false, reason: 'invalidJson' };
	}
	if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
		return { ok: false, reason: 'notObject' };
	}
	if (reservedLlmRequestParamKeys.some(key => key in parsed)) {
		return { ok: false, reason: 'reservedKey' };
	}
	return { ok: true, params: parsed as LlmExtraParams };
}

function finiteNumber(value: number | null | undefined): number | undefined {
	return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * ユーザー直指定モードの主要パラメータと JSON 追加パラメータを結合する。
 * JSON 側を後へマージし、同じキーでは JSON 側を優先する。
 */
export function buildDirectLlmRequestParams(input: {
	temperature?: number | null;
	topP?: number | null;
	maxTokens?: number | null;
	presencePenalty?: number | null;
	frequencyPenalty?: number | null;
	seed?: number | null;
	reasoningEffort?: string | null;
	extraParamsJson?: string | null;
}): LlmExtraParamsParseResult {
	const extra = parseLlmExtraParamsJson(input.extraParamsJson);
	if (!extra.ok) return extra;

	const params: LlmExtraParams = {};
	const temperature = finiteNumber(input.temperature);
	const topP = finiteNumber(input.topP);
	const maxTokens = finiteNumber(input.maxTokens);
	const presencePenalty = finiteNumber(input.presencePenalty);
	const frequencyPenalty = finiteNumber(input.frequencyPenalty);
	const seed = finiteNumber(input.seed);
	const reasoningEffort = input.reasoningEffort?.trim();

	if (temperature != null) params.temperature = temperature;
	if (topP != null) params.top_p = topP;
	if (maxTokens != null) {
		const integerMaxTokens = Math.floor(maxTokens);
		if (integerMaxTokens > 0) params.max_tokens = integerMaxTokens;
	}
	if (presencePenalty != null) params.presence_penalty = presencePenalty;
	if (frequencyPenalty != null) params.frequency_penalty = frequencyPenalty;
	if (seed != null) params.seed = Math.floor(seed);
	if (reasoningEffort != null && reasoningEffort !== '') params.reasoning_effort = reasoningEffort;

	return { ok: true, params: { ...params, ...extra.params } };
}
