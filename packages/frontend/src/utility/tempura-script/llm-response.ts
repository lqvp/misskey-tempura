/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * LLM API レスポンスの最小限の型定義
 *
 * store / os / instance といった heavyweight な依存を持たない純粋モジュールとして分離することで、
 * レスポンス解析のユニットテストを単独で実行できるようにしている。
 */
export type LLMCandidatePart = { text?: string; thought?: boolean; file_data?: { mime_type: string; file_uri: string } };
export type LLMCandidateContent = { parts?: LLMCandidatePart[] };
export type LLMCandidate = { content?: LLMCandidateContent };
export type LLMCandidatesResponse = {
	candidates?: LLMCandidate[];
	error?: { message?: string; code?: number };
};

// Gemini 時代の公開型名。新規コードでは LLM* 名を使う。
export type GeminiPart = LLMCandidatePart;
export type GeminiContent = LLMCandidateContent;
export type GeminiCandidate = LLMCandidate;
export type GeminiGenerateContentResponse = LLMCandidatesResponse;

export type OpenAIChatContentBlock = {
	type?: string;
	text?: string;
	closed?: boolean;
	thinking?: string | Array<{ text?: string }>;
};
export type OpenAIChatChoice = { message?: { role?: string; content?: string | OpenAIChatContentBlock[] | null } };
export type OpenAIChatCompletionResponse = {
	choices?: OpenAIChatChoice[];
	error?: { message?: string; code?: number };
};

/** candidates 形式と OpenAI 互換形式のレスポンスをまとめた型 */
export type LLMResponse = LLMCandidatesResponse | OpenAIChatCompletionResponse;

/**
 * 候補形式の生成結果からテキストを取り出す
 *
 * @param result candidates 形式の LLM API レスポンス
 * 応答本文は複数の part に分割されて返ることがあるため、思考 (thought) 以外の
 * テキスト part を順序どおり連結する。
 *
 * @returns 候補のテキスト (本文が無い場合は空文字)
 * @throws レスポンスの形式が不正な場合は Error
 */
export function extractCandidateText(result: LLMCandidatesResponse): string {
	// 共通の候補抽出処理
	if (
		!result.candidates ||
		result.candidates.length === 0 ||
		!result.candidates[0].content ||
		!result.candidates[0].content.parts ||
		result.candidates[0].content.parts.length === 0
	) {
		throw new Error('LLM応答の形式が不正です。candidates, content, partsのいずれかが存在しません。');
	}
	return result.candidates[0].content.parts
		.filter((part) => part.thought !== true)
		.map((part) => part.text ?? '')
		.join('');
}

/**
 * OpenAI 互換 Chat Completions の生成結果からテキストを取り出す
 *
 * @param result Chat Completions API のレスポンス
 * @returns アシスタントメッセージのテキスト (本文が無い場合は空文字)
 * @throws レスポンスの形式が不正な場合は Error
 */
export function extractOpenAIChatText(result: OpenAIChatCompletionResponse): string {
	if (!result.choices || result.choices.length === 0 || !result.choices[0].message) {
		throw new Error('LLM応答の形式が不正です。choices または message が存在しません。');
	}
	const content = result.choices[0].message.content;
	if (typeof content === 'string') return content;
	if (!Array.isArray(content)) return '';
	return content
		.filter(part => part.type !== 'thinking')
		.map(part => part.text ?? '')
		.join('');
}

/**
 * プロバイダを問わず LLM の生成結果からテキストを取り出す
 *
 * candidates 形式と OpenAI 互換形式 (choices) を自動判別する。
 *
 * @param result LLM API のレスポンス
 * @returns 生成されたテキスト
 * @throws レスポンスの形式が不正な場合は Error
 */
export function extractLLMText(result: LLMResponse): string {
	if ('choices' in result && result.choices) {
		return extractOpenAIChatText(result);
	}
	return extractCandidateText(result as LLMCandidatesResponse);
}
