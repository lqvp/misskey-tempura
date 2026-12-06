/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as stream from 'node:stream';
import { Injectable } from '@nestjs/common';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import type { Response } from 'node-fetch';

/**
 * OpenAI 互換 API への接続情報
 *
 * apiKey は送信ヘッダだけに使い、例外メッセージへ出すときは必ず redactErrorMessage を通す。
 */
export type OpenAiCompatibleLlmConnection = {
	userSpecified: boolean;
	apiKey: string;
	baseURL: string;
};

export type OpenAiCompatibleLlmConnectionResolution =
	| { ok: true; connection: OpenAiCompatibleLlmConnection }
	| { ok: false; errorMessage: string };

export type OpenAiCompatibleLlmExtraParams = Record<string, unknown>;

export type OpenAiCompatibleLlmExtraParamsParseResult =
	| { ok: true; params: OpenAiCompatibleLlmExtraParams }
	| { ok: false; reason: 'invalidJson' | 'notObject' | 'reservedKey' };

const reservedLlmRequestParamKeys = ['model', 'messages', 'stream'] as const;

/** サーバー提供 LLM の追加パラメータ JSON を検証して読み出す */
export function parseOpenAiCompatibleLlmExtraParamsJson(json: string | null | undefined): OpenAiCompatibleLlmExtraParamsParseResult {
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
	return { ok: true, params: parsed as OpenAiCompatibleLlmExtraParams };
}

/** 送信内容や応答形式を壊すキーは、保存値が壊れていても上流へ送らない */
export function sanitizeOpenAiCompatibleLlmParams(params: OpenAiCompatibleLlmExtraParams): OpenAiCompatibleLlmExtraParams {
	return Object.fromEntries(Object.entries(params).filter(([key]) => !reservedLlmRequestParamKeys.includes(key as typeof reservedLlmRequestParamKeys[number])));
}

/**
 * モデルの画像入力対応判定に使うヒント。
 * プロバイダごとにモダリティ情報の格納場所が異なるため、
 * 解釈はフロントエンドに委ねて、サーバーは主要キーをそのまま透過する。
 */
export interface OpenAiCompatibleLlmModelHints {
	id: string;
	input_modalities?: unknown;
	inputModalities?: unknown;
	modality?: unknown;
	type?: unknown;
	architecture?: unknown;
	capabilities?: unknown;
	context_window?: unknown;
	contextWindow?: unknown;
	max_context_length?: unknown;
	maxContextLength?: unknown;
	context_length?: unknown;
	contextLength?: unknown;
	supported_parameters?: unknown;
	supportedParameters?: unknown;
	parameters?: unknown;
	isServerModel?: boolean;
}

function resolveOpenAiCompatibleBaseURL(
	overriddenBaseUrl: string | null | undefined,
	serverBaseUrl: string | null,
	compatibility: 'generation' | 'model-list',
): string {
	if (compatibility === 'model-list') {
		// 既存の notes/llm-models 互換: trim はせず、空文字のユーザー指定だけ
		// サーバー設定へフォールバックする
		return (overriddenBaseUrl || serverBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
	}

	// 既存の notes/llm-gen 互換: trim し、空文字ならサーバー設定へは戻らず既定URLへ倒す
	const rawBaseURL = overriddenBaseUrl != null
		? overriddenBaseUrl.trim()
		: (serverBaseUrl?.trim() || '');
	return (rawBaseURL || 'https://api.openai.com/v1').replace(/\/+$/, '');
}

/**
 * /models の要素からヒント用キーだけを取り出す (id が無ければ null)
 */
function pickModelHints(model: unknown): OpenAiCompatibleLlmModelHints | null {
	if (model == null || typeof model !== 'object') return null;
	const record = model as Record<string, unknown>;
	if (typeof record.id !== 'string') return null;
	const hints: OpenAiCompatibleLlmModelHints = { id: record.id };
	for (const key of [
		'input_modalities',
		'inputModalities',
		'modality',
		'type',
		'architecture',
		'capabilities',
		'context_window',
		'contextWindow',
		'max_context_length',
		'maxContextLength',
		'context_length',
		'contextLength',
		'supported_parameters',
		'supportedParameters',
		'parameters',
	] as const) {
		if (key in record) {
			(hints as unknown as Record<string, unknown>)[key] = record[key];
		}
	}
	return hints;
}

@Injectable()
export class OpenAiCompatibleLlmService {
	constructor(
		private httpRequestService: HttpRequestService,
	) {}

	/**
	 * ユーザー指定とサーバー設定を既存の公開 API 互換の優先順位で解決する。
	 *
	 * ユーザーが baseUrl だけを指定した場合はサーバーの API キーを外部ホストへ送らない
	 * (apiKey も指定されていなければエラー)。baseUrl / apiKey のどちらかがあれば
	 * ユーザー直指定として扱い、サーバー提供機能の有効状態は endpoint 側で判断する。
	 */
	public resolveConnection(serverSettings: {
		serverOpenAIBaseURL: string | null;
		serverOpenAIApiKey: string | null;
	}, overrides: {
		baseUrl?: string | null;
		apiKey?: string | null;
	}, options: {
		baseUrlCompatibility?: 'generation' | 'model-list';
	} = {}): OpenAiCompatibleLlmConnectionResolution {
		const userSpecified = overrides.baseUrl != null || overrides.apiKey != null;
		const apiKey = overrides.apiKey != null ? overrides.apiKey
			: overrides.baseUrl != null ? null
			: serverSettings.serverOpenAIApiKey;
		if (!apiKey) {
			return {
				ok: false,
				errorMessage: overrides.baseUrl != null
					? 'apiKey is required when baseUrl is specified'
					: 'OpenAI-compatible API key is not configured on server',
			};
		}

		return {
			ok: true,
			connection: {
				userSpecified,
				apiKey,
				baseURL: resolveOpenAiCompatibleBaseURL(overrides.baseUrl, serverSettings.serverOpenAIBaseURL, options.baseUrlCompatibility ?? 'generation'),
			},
		};
	}

	/**
	 * Chat Completions へ 1 回 POST する。再送・画像フォールバックの判断は呼び出し側に残す。
	 */
	public async sendChatCompletion(connection: OpenAiCompatibleLlmConnection, args: {
		model: string;
		prompt: string;
		content: string | unknown[];
		params?: OpenAiCompatibleLlmExtraParams;
		timeout: number;
		signal?: AbortSignal;
	}): Promise<Response> {
		return await this.httpRequestService.send(`${connection.baseURL}/chat/completions`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				Authorization: `Bearer ${connection.apiKey}`,
			},
			body: JSON.stringify({
				...sanitizeOpenAiCompatibleLlmParams(args.params ?? {}),
				model: args.model,
				messages: [
					{ role: 'system', content: args.prompt },
					{ role: 'user', content: args.content },
				],
			}),
			timeout: args.timeout,
			signal: args.signal,
			isLocalAddressAllowed: false,
		}, {
			throwErrorWhenResponseNotOk: false,
		});
	}

	/**
	 * OpenAI 互換 API の GET /models から、フロントエンドが判定に使うキーだけを返す。
	 */
	public async fetchModelHints(connection: OpenAiCompatibleLlmConnection): Promise<OpenAiCompatibleLlmModelHints[]> {
		const response = await this.httpRequestService.send(`${connection.baseURL}/models`, {
			method: 'GET',
			headers: {
				Authorization: `Bearer ${connection.apiKey}`,
			},
			timeout: 30000,
			isLocalAddressAllowed: false,
		}, {
			throwErrorWhenResponseNotOk: true,
		});

		const data = await response.json() as { data?: unknown[] };
		// ヒント用キーのみ返す (OpenRouter は数百件返すため件数上限も設ける)
		return (data.data ?? [])
			.map(pickModelHints)
			.filter((m): m is OpenAiCompatibleLlmModelHints => m != null)
			.slice(0, 500);
	}

	/** API キーが例外メッセージへ混入していたら隠す */
	public redactErrorMessage(error: unknown, apiKey: string | null): string {
		const rawErrorMessage = error instanceof Error ? error.message : 'Unknown error occurred';
		return apiKey
			? rawErrorMessage.split(apiKey).join('[REDACTED]')
			: rawErrorMessage;
	}

	/** 読まない応答本文を破棄し、接続を滞留させない */
	public disposeUnusedBody(response: Response): void {
		if (response.body instanceof stream.Readable) {
			response.body.destroy();
		}
	}
}
