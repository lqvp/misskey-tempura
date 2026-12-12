/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { i18n } from '@/i18n.js';

export const noteFooterCoreActionKeys = [
	'reply',
	'renote',
	'like',
	'reaction',
	'clip',
	'menu',
] as const;

export const noteFooterMenuActionKeys = [
	'details',
	'quote',
	'copyContent',
	'copyLink',
	'copyRemoteLink',
	'showOnRemote',
	'embed',
	'translate',
	'llmTranslateNote',
	'summarizeNote',
	'favorite',
	'muteThread',
	'pin',
	'reportAbuse',
	'deleteAndEdit',
	'makePrivate',
	'delete',
	'deleteWithFiles',
	'copyNoteId',
] as const;

export type NoteFooterCoreActionKey = (typeof noteFooterCoreActionKeys)[number];
export type NoteFooterMenuActionKey = (typeof noteFooterMenuActionKeys)[number];
export type NoteFooterActionKey = NoteFooterCoreActionKey | NoteFooterMenuActionKey;

export const noteFooterItemDef: Record<NoteFooterActionKey, {
	title: string;
	icon: string;
}> = {
	reply: {
		title: i18n.ts.reply,
		icon: 'ti-arrow-back-up',
	},
	renote: {
		title: i18n.ts.renote,
		icon: 'ti-repeat',
	},
	like: {
		title: i18n.ts.like,
		icon: 'ti-heart',
	},
	reaction: {
		title: i18n.ts.reaction,
		icon: 'ti-mood-plus',
	},
	clip: {
		title: i18n.ts.clip,
		icon: 'ti-paperclip',
	},
	menu: {
		title: i18n.ts.menu,
		icon: 'ti-dots',
	},
	details: {
		title: i18n.ts.details,
		icon: 'ti-info-circle',
	},
	quote: {
		title: i18n.ts.quote,
		icon: 'ti-quote',
	},
	copyContent: {
		title: i18n.ts.copyContent,
		icon: 'ti-copy',
	},
	copyLink: {
		title: i18n.ts.copyLink,
		icon: 'ti-link',
	},
	copyRemoteLink: {
		title: i18n.ts.copyRemoteLink,
		icon: 'ti-link',
	},
	showOnRemote: {
		title: i18n.ts.showOnRemote,
		icon: 'ti-external-link',
	},
	embed: {
		title: i18n.ts.embed,
		icon: 'ti-code',
	},
	translate: {
		title: i18n.ts.translate,
		icon: 'ti-language-hiragana',
	},
	llmTranslateNote: {
		title: i18n.ts._llm.translateNote,
		icon: 'ti-language',
	},
	summarizeNote: {
		title: i18n.ts._llm.summarizeNote,
		icon: 'ti-file-text',
	},
	favorite: {
		title: i18n.ts.favorite,
		icon: 'ti-star',
	},
	muteThread: {
		title: i18n.ts.muteThread,
		icon: 'ti-message-off',
	},
	pin: {
		title: i18n.ts.pin,
		icon: 'ti-pin',
	},
	reportAbuse: {
		title: i18n.ts.reportAbuse,
		icon: 'ti-exclamation-circle',
	},
	deleteAndEdit: {
		title: i18n.ts.deleteAndEdit,
		icon: 'ti-edit',
	},
	makePrivate: {
		title: i18n.ts._makePrivate.text,
		icon: 'ti-eye-off',
	},
	delete: {
		title: i18n.ts.delete,
		icon: 'ti-trash',
	},
	deleteWithFiles: {
		title: i18n.ts.deleteWithFiles,
		icon: 'ti-copy-x',
	},
	copyNoteId: {
		title: i18n.ts.copyNoteId,
		icon: 'ti-hash',
	},
};

const noteFooterActionKeys = new Set<string>([
	...noteFooterCoreActionKeys,
	...noteFooterMenuActionKeys,
]);
const menuActionKeys = new Set<string>(noteFooterMenuActionKeys);

export function isNoteFooterActionKey(value: string | null | undefined): value is NoteFooterActionKey {
	return typeof value === 'string' && noteFooterActionKeys.has(value);
}

export function isNoteFooterMenuActionKey(value: NoteFooterActionKey): value is NoteFooterMenuActionKey {
	return menuActionKeys.has(value);
}

export function normalizeNoteFooterActions(actions: readonly string[]): NoteFooterActionKey[] {
	const normalized: NoteFooterActionKey[] = [];
	for (const action of actions) {
		if (isNoteFooterActionKey(action) && !normalized.includes(action)) {
			normalized.push(action);
		}
	}
	return normalized;
}

function insertLegacyClipAction(normalized: NoteFooterActionKey[]): NoteFooterActionKey[] {
	if (normalized.includes('clip')) return normalized;

	const menuIndex = normalized.indexOf('menu');
	if (menuIndex === -1) return [...normalized, 'clip'];
	return [
		...normalized.slice(0, menuIndex),
		'clip',
		...normalized.slice(menuIndex),
	];
}

export function getEffectiveNoteFooterActions(actions: readonly string[], showClipButtonInNoteFooter: boolean): NoteFooterActionKey[] {
	const normalized = normalizeNoteFooterActions(actions);
	if (!showClipButtonInNoteFooter) return normalized.filter(action => action !== 'clip');
	return insertLegacyClipAction(normalized);
}

export function getConfigurableNoteFooterActions(actions: readonly string[], showClipButtonInNoteFooter: boolean): NoteFooterActionKey[] {
	const normalized = normalizeNoteFooterActions(actions);
	if (!showClipButtonInNoteFooter) return normalized;
	return insertLegacyClipAction(normalized);
}

export function canRenoteNote(note: Misskey.entities.Note, userId?: string): boolean {
	return ['public', 'public_non_ltl', 'home'].includes(note.visibility) || (note.visibility === 'followers' && note.userId === userId);
}

export type NoteFooterMenuActionContext = {
	note: Misskey.entities.Note;
	signedIn: boolean;
	userId?: string;
	isModerator?: boolean;
	isAdmin?: boolean;
	devMode: boolean;
	webTranslatorAvailable: boolean;
	canUseTranslator: boolean;
	translatorAvailable: boolean;
	canUseLlm: boolean;
	canUseMakePrivate: boolean;
};

export function isNoteFooterMenuActionAvailable(action: NoteFooterMenuActionKey, ctx: NoteFooterMenuActionContext): boolean {
	const link = ctx.note.url ?? ctx.note.uri;
	const canEmbed = link == null && !['specified', 'followers'].includes(ctx.note.visibility);

	if (!ctx.signedIn) {
		switch (action) {
			case 'details':
			case 'copyContent':
			case 'copyLink':
				return true;
			case 'copyRemoteLink':
			case 'showOnRemote':
				return link != null;
			case 'embed':
				return canEmbed;
			default:
				return false;
		}
	}

	const isOwnNote = ctx.note.userId === ctx.userId;
	const canModerateNote = isOwnNote || ctx.isModerator === true || ctx.isAdmin === true;

	switch (action) {
		case 'details':
		case 'copyContent':
		case 'copyLink':
		case 'favorite':
		case 'muteThread':
			return true;
		case 'quote':
			return canRenoteNote(ctx.note, ctx.userId);
		case 'copyRemoteLink':
		case 'showOnRemote':
			return link != null;
		case 'embed':
			return canEmbed;
		case 'translate':
			return ctx.webTranslatorAvailable || (ctx.canUseTranslator && ctx.translatorAvailable);
		case 'llmTranslateNote':
			return ctx.canUseLlm && ((ctx.note.text ?? '').trim() !== '' || (ctx.note.cw ?? '').trim() !== '');
		case 'summarizeNote':
			return ctx.canUseLlm;
		case 'pin':
		case 'deleteAndEdit':
			return isOwnNote;
		case 'reportAbuse':
			return !isOwnNote;
		case 'makePrivate':
			return isOwnNote && ctx.canUseMakePrivate;
		case 'delete':
			return canModerateNote;
		case 'deleteWithFiles':
			return canModerateNote && (ctx.note.files?.length ?? 0) > 0;
		case 'copyNoteId':
			return ctx.devMode;
	}
}
