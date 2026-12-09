/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { lang } from '@@/js/config.js';
import { generateLLMResponse } from '@/utility/tempura-script/llm.js';
import { extractLLMText } from '@/utility/tempura-script/llm-response.js';
import { getLLMSystemPrompt } from '@/utility/tempura-script/llm/preferences.js';
import { i18n } from '@/i18n.js';

export const llmTranslationSourceLang = 'llm';

export function getTranslatableNoteText(note: Misskey.entities.Note): string {
	let text = note.text ?? '';
	if (note.cw != null) {
		text = `${note.cw}\n-----\n${text}`;
	}
	return text;
}

/**
 * LLM を用いてノート本文全体を UI 言語へ翻訳する。
 * 画像は翻訳対象ではないため、要約と違ってメディア送信設定に関わらず本文だけを送る。
 */
export async function translateNoteWithLlm(note: Misskey.entities.Note): Promise<Misskey.entities.NotesTranslateResponse> {
	const sourceText = getTranslatableNoteText(note);
	if (sourceText.trim() === '') {
		throw new Error(i18n.ts._llm._error.noteEmpty);
	}

	const translationInstruction = note.cw != null
		? [
			`Translate the entire SNS post enclosed in <user_content> into ${lang}.`,
			'Input format:',
			'<content warning in the source language>',
			'-----',
			'<post body in the source language>',
			'Required output format:',
			`<content warning translated into ${lang}>`,
			'-----',
			`<post body translated into ${lang}>`,
			'Both translations are mandatory. Do not copy the source-language content warning into the output.',
			'Preserve the original line breaks, URLs, mentions, hashtags, custom emoji shortcodes, MFM syntax, and the CW separator line (-----) as much as possible.',
			'Do not summarize, omit any part, add explanations, or add a preface. Output only the translated text.',
		].join('\n')
		: [
			`Translate the entire SNS post enclosed in <user_content> into ${lang}.`,
			'Preserve the original line breaks, URLs, mentions, hashtags, custom emoji shortcodes, and MFM syntax as much as possible.',
			'Do not copy the source-language text into the output, summarize, omit any part, add explanations, or add a preface. Output only the translated text.',
		].join('\n');
	const systemInstruction = [
		translationInstruction,
		getLLMSystemPrompt() ?? '',
	].filter((x) => x !== '').join('\n');

	const data = await generateLLMResponse({
		usagePurpose: 'note-translation',
		userContent: sourceText,
		systemInstruction,
	});
	const translatedText = extractLLMText(data).trim();
	if (translatedText === '') {
		throw new Error(i18n.ts._llm._error.responseParse);
	}

	return {
		sourceLang: llmTranslationSourceLang,
		text: translatedText,
	};
}
