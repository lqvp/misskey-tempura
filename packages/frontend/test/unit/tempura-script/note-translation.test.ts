/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Misskey from 'misskey-js';

vi.mock('@/utility/tempura-script/llm.js', () => ({
	generateLLMResponse: vi.fn(),
}));

import { generateLLMResponse } from '@/utility/tempura-script/llm.js';
import { getTranslatableNoteText, llmTranslationSourceLang, translateNoteWithLlm } from '@/utility/tempura-script/note-translation.js';

describe('note translation', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('combines CW and body in the same translatable text', () => {
		const note = {
			cw: 'warning',
			text: 'hello\nworld',
		} as Misskey.entities.Note;

		expect(getTranslatableNoteText(note)).toBe('warning\n-----\nhello\nworld');
	});

	it('requests a full translation without attaching note media', async () => {
		vi.mocked(generateLLMResponse).mockResolvedValueOnce({
			choices: [{ message: { role: 'assistant', content: 'translated text\nsecond line' } }],
		});
		const note = {
			cw: 'warning',
			text: 'hello',
			files: [{ type: 'image/png', url: 'https://example.com/image.png' }],
		} as unknown as Misskey.entities.Note;

		const result = await translateNoteWithLlm(note);

		expect(result).toEqual({
			sourceLang: llmTranslationSourceLang,
			text: 'translated text\nsecond line',
		});
		expect(generateLLMResponse).toHaveBeenCalledWith(expect.objectContaining({
			usagePurpose: 'note-translation',
			userContent: 'warning\n-----\nhello',
		}));
		expect(vi.mocked(generateLLMResponse).mock.calls[0][0]).not.toHaveProperty('note');
		expect(vi.mocked(generateLLMResponse).mock.calls[0][0].systemInstruction).toContain('Translate the entire SNS post');
		expect(vi.mocked(generateLLMResponse).mock.calls[0][0].systemInstruction).toContain('Both translations are mandatory');
	});

	it('uses a plain translation prompt for notes without CW', async () => {
		vi.mocked(generateLLMResponse).mockResolvedValueOnce({
			choices: [{ message: { role: 'assistant', content: 'translated text' } }],
		});

		await translateNoteWithLlm({ text: 'hello', cw: null } as unknown as Misskey.entities.Note);

		const systemInstruction = vi.mocked(generateLLMResponse).mock.calls[0][0].systemInstruction;
		expect(systemInstruction).toContain('Output only the translated text');
		expect(systemInstruction).not.toContain('Required output format');
	});

	it('rejects notes without translatable text', async () => {
		await expect(translateNoteWithLlm({ text: null, cw: null } as unknown as Misskey.entities.Note)).rejects.toThrow();
		expect(generateLLMResponse).not.toHaveBeenCalled();
	});
});
