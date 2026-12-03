/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';

/**
 * Gemini 時代に保存された preference key と現在の意味づけの対応。
 *
 * これらのキー文字列はブラウザ / サーバーに保存済みのユーザー設定そのものなので、
 * リネームすると既存値が失われる。内部ではこのモジュールの neutral な関数名を使い、
 * 旧Gemini名は永続化境界の alias としてだけ残す。
 */
export const legacyLLMPreferenceKeys = {
	useServerLLMAPI: 'useGeminiLLMAPI',
	useLLMWithMedia: 'useGeminiWithMedia',
	llmSystemPrompt: 'geminiSystemPrompt',
	llmNotePrompt: 'geminiPromptNote',
	llmProfilePrompt: 'geminiPromptProfile',
} as const;

export function isServerLLMPreferred(): boolean {
	return prefer.s[legacyLLMPreferenceKeys.useServerLLMAPI];
}

export function setServerLLMPreferred(value: boolean): void {
	prefer.s[legacyLLMPreferenceKeys.useServerLLMAPI] = value;
}

export function isLLMMediaEnabled(): boolean {
	const { [legacyLLMPreferenceKeys.useLLMWithMedia]: useLLMWithMedia = true } = prefer.s;
	return useLLMWithMedia;
}

export function getLLMSystemPrompt(): string | null {
	return prefer.s[legacyLLMPreferenceKeys.llmSystemPrompt];
}

export function getLLMNotePrompt(): string | null {
	return prefer.s[legacyLLMPreferenceKeys.llmNotePrompt];
}

export function getLLMProfilePrompt(): string | null {
	return prefer.s[legacyLLMPreferenceKeys.llmProfilePrompt];
}
