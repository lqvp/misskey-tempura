/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, test, assert } from 'vitest';
import type * as Misskey from 'misskey-js';
import { getConfigurableNoteFooterActions, getEffectiveNoteFooterActions, isNoteFooterMenuActionAvailable, normalizeNoteFooterActions } from '@/utility/note-footer.js';
import { getNoteMenuActionPresentation, isNoteMenuActionVisible } from '@/utility/note-menu-action-registry.js';
import { i18n } from '@/i18n.js';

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

	test('drops actions that are not valid note footer buttons', () => {
		assert.deepEqual(normalizeNoteFooterActions(['reply', 'share', 'unclip', 'user', 'channel', 'removeFromAntenna', 'quote']), ['reply', 'quote']);
	});

	test('keeps surface-specific quote availability in the shared registry', () => {
		const note = {
			userId: 'other-user',
			visibility: 'public',
			files: [],
		} as unknown as Misskey.entities.Note;
		const ctx = {
			note,
			signedIn: true,
			userId: 'me',
			devMode: false,
			webTranslatorAvailable: false,
			canUseTranslator: false,
			translatorAvailable: false,
			canUseLlm: false,
			canUseMakePrivate: false,
			directRenote: false,
		};

		assert.isTrue(isNoteMenuActionVisible('quote', ctx, 'footer'));
		assert.isFalse(isNoteMenuActionVisible('quote', ctx, 'menu'));
		assert.isTrue(isNoteMenuActionVisible('quote', { ...ctx, directRenote: true }, 'menu'));
	});

	test('keeps signed-out copyNoteId menu compatibility in the shared registry', () => {
		const note = {
			userId: 'other-user',
			visibility: 'public',
			files: [],
		} as unknown as Misskey.entities.Note;
		const ctx = {
			note,
			signedIn: false,
			devMode: true,
			webTranslatorAvailable: false,
			canUseTranslator: false,
			translatorAvailable: false,
			canUseLlm: false,
			canUseMakePrivate: false,
		};

		assert.isTrue(isNoteMenuActionVisible('copyNoteId', ctx, 'menu'));
		assert.isFalse(isNoteMenuActionVisible('copyNoteId', ctx, 'footer'));
	});

	test('uses registry presentations for footer state labels', () => {
		assert.equal(getNoteMenuActionPresentation('favorite', 'footer', {}).title, i18n.ts.favoriteToggle);
		assert.equal(getNoteMenuActionPresentation('favorite', 'footer', { isFavorited: true }).title, i18n.ts.unfavorite);
		assert.equal(getNoteMenuActionPresentation('favorite', 'footer', { isFavorited: false }).title, i18n.ts.favorite);
		assert.equal(getNoteMenuActionPresentation('pin', 'menu', { isPinned: true }).title, i18n.ts.unpin);
	});

	test('hides remote link actions for empty remote URLs', () => {
		const note = {
			userId: 'other-user',
			visibility: 'public',
			files: [],
			url: '',
			uri: null,
		} as unknown as Misskey.entities.Note;
		const ctx = {
			note,
			signedIn: true,
			userId: 'me',
			devMode: false,
			webTranslatorAvailable: false,
			canUseTranslator: false,
			translatorAvailable: false,
			canUseLlm: false,
			canUseMakePrivate: false,
		};

		assert.isFalse(isNoteMenuActionVisible('copyRemoteLink', ctx, 'menu'));
		assert.isFalse(isNoteMenuActionVisible('showOnRemote', ctx, 'menu'));
		assert.isFalse(isNoteMenuActionVisible('embed', ctx, 'menu'));
	});
});
