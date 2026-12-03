/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { i18n } from '@/i18n.js';
import {
	getNoteMenuActionPresentation,
	isNoteMenuActionVisible,
	noteFooterCoreActionKeys,
	noteFooterMenuActionKeys,
} from '@/utility/note-menu-action-registry.js';
import type {
	NoteFooterActionKey,
	NoteFooterCoreActionKey,
	NoteFooterMenuActionKey,
	NoteMenuActionVisibilityContext,
} from '@/utility/note-menu-action-registry.js';

export {
	canRenoteNote,
	noteFooterCoreActionKeys,
	noteFooterMenuActionKeys,
} from '@/utility/note-menu-action-registry.js';
export type {
	NoteFooterActionKey,
	NoteFooterCoreActionKey,
	NoteFooterMenuActionKey,
} from '@/utility/note-menu-action-registry.js';

export type NoteFooterMenuActionContext = NoteMenuActionVisibilityContext;

type NoteFooterItemPresentation = {
	title: string;
	icon: string;
};

const coreNoteFooterItemDef: Record<NoteFooterCoreActionKey, NoteFooterItemPresentation> = {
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
};

const menuNoteFooterItemDef = Object.fromEntries(noteFooterMenuActionKeys.map(action => {
	const presentation = getNoteMenuActionPresentation(action, 'footer');
	return [action, {
		title: presentation.title,
		icon: presentation.icon,
	}];
})) as Record<NoteFooterMenuActionKey, NoteFooterItemPresentation>;

export const noteFooterItemDef: Record<NoteFooterActionKey, NoteFooterItemPresentation> = {
	...coreNoteFooterItemDef,
	...menuNoteFooterItemDef,
};

const noteFooterActionKeys = new Set<string>([
	...noteFooterCoreActionKeys,
	...noteFooterMenuActionKeys,
]);
const menuActionKeys = new Set<string>(noteFooterMenuActionKeys);

export function isNoteFooterActionKey(value: string | null | undefined): value is NoteFooterActionKey {
	return typeof value === 'string' && noteFooterActionKeys.has(value);
}

export function isNoteFooterMenuActionKey(value: string | null | undefined): value is NoteFooterMenuActionKey {
	return typeof value === 'string' && menuActionKeys.has(value);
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

export function isNoteFooterMenuActionAvailable(action: NoteFooterMenuActionKey, ctx: NoteFooterMenuActionContext): boolean {
	return isNoteMenuActionVisible(action, ctx, 'footer');
}
