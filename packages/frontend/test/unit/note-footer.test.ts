/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, test, assert } from 'vitest';
import type * as Misskey from 'misskey-js';
import { getConfigurableNoteFooterActions, getEffectiveNoteFooterActions, isNoteFooterMenuActionAvailable, normalizeNoteFooterActions } from '@/utility/note-footer.js';

describe('note-footer', () => {
	test('normalizes invalid and duplicated actions', () => {
		assert.deepEqual(normalizeNoteFooterActions(['reply', 'invalid', 'renote', 'reply', 'menu']), ['reply', 'renote', 'menu']);
	});

	test('keeps legacy clip button before menu', () => {
		assert.deepEqual(getEffectiveNoteFooterActions(['reply', 'renote', 'menu'], true), ['reply', 'renote', 'clip', 'menu']);
	});

	test('does not duplicate explicitly configured clip button', () => {
		assert.deepEqual(getEffectiveNoteFooterActions(['clip', 'reply', 'menu'], true), ['clip', 'reply', 'menu']);
	});

	test('legacy switch hides explicitly configured clip button', () => {
		assert.deepEqual(getEffectiveNoteFooterActions(['clip', 'reply', 'menu'], false), ['reply', 'menu']);
	});

	test('keeps hidden clip position in editor configuration', () => {
		assert.deepEqual(getConfigurableNoteFooterActions(['reply', 'clip', 'menu'], false), ['reply', 'clip', 'menu']);
	});

	test('appends legacy clip button when menu is hidden', () => {
		assert.deepEqual(getEffectiveNoteFooterActions(['reply', 'reaction'], true), ['reply', 'reaction', 'clip']);
	});

	test('hides ownership-only menu actions for other users notes', () => {
		const note = {
			userId: 'other-user',
			visibility: 'public',
			files: [],
		} as unknown as Misskey.entities.Note;
		const ctx = {
			note,
			signedIn: true,
			userId: 'me',
			devMode: true,
			webTranslatorAvailable: false,
			canUseTranslator: true,
			translatorAvailable: true,
			canUseLlm: true,
			canUseMakePrivate: true,
		};

		assert.isFalse(isNoteFooterMenuActionAvailable('deleteAndEdit', ctx));
		assert.isFalse(isNoteFooterMenuActionAvailable('pin', ctx));
		assert.isTrue(isNoteFooterMenuActionAvailable('reportAbuse', ctx));
	});

	test('quote is available independently of direct renote', () => {
		const note = {
			userId: 'other-user',
			visibility: 'public',
			files: [],
		} as unknown as Misskey.entities.Note;

		for (const visibility of ['public', 'public_non_ltl']) {
			assert.isTrue(isNoteFooterMenuActionAvailable('quote', {
				note: { ...note, visibility } as Misskey.entities.Note,
				signedIn: true,
				userId: 'me',
				devMode: false,
				webTranslatorAvailable: false,
				canUseTranslator: false,
				translatorAvailable: false,
				canUseLlm: false,
				canUseMakePrivate: false,
			}));
		}
	});

	test('llmTranslateNote requires llm access and translatable text', () => {
		const baseCtx = {
			signedIn: true,
			userId: 'me',
			devMode: false,
			webTranslatorAvailable: false,
			canUseTranslator: false,
			translatorAvailable: false,
			canUseMakePrivate: false,
		};
		const note = {
			userId: 'other-user',
			visibility: 'public',
			text: 'hello',
			cw: null,
			files: [],
		} as unknown as Misskey.entities.Note;

		assert.isTrue(isNoteFooterMenuActionAvailable('llmTranslateNote', { ...baseCtx, note, canUseLlm: true }));
		assert.isFalse(isNoteFooterMenuActionAvailable('llmTranslateNote', { ...baseCtx, note, canUseLlm: false }));
		assert.isFalse(isNoteFooterMenuActionAvailable('llmTranslateNote', {
			...baseCtx,
			note: { ...note, text: null, cw: null } as Misskey.entities.Note,
			canUseLlm: true,
		}));
	});

	test('drops actions that are not valid note footer buttons', () => {
		assert.deepEqual(normalizeNoteFooterActions(['reply', 'share', 'unclip', 'user', 'channel', 'removeFromAntenna', 'quote']), ['reply', 'quote']);
	});
});
