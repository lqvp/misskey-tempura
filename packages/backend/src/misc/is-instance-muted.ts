/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { MiNote } from '@/models/Note.js';
import type { Packed } from './json-schema.js';

export function isInstanceMuted(note: Packed<'Note'> | MiNote, mutedInstances: Set<string>): boolean {
	if (mutedInstances.has(note.user?.host ?? '')) return true;
	if (mutedInstances.has(note.reply?.user?.host ?? '')) return true;
	if (mutedInstances.has(note.renote?.user?.host ?? '')) return true;

	return false;
}

export function isUserFromMutedInstance(notif: Packed<'Notification'>, mutedInstances: Set<string>): boolean {
	if (mutedInstances.has(notif.user?.host ?? '')) return true;

	return false;
}

export function isInstanceBlocked(note: Packed<'Note'> | MiNote, blockedInstances: Set<string>): boolean {
	if (blockedInstances.has((note as MiNote).userHost ?? note.user?.host ?? '')) return true;
	if (blockedInstances.has((note as MiNote).replyUserHost ?? note.reply?.user?.host ?? '')) return true;
	if (blockedInstances.has((note as MiNote).renoteUserHost ?? note.renote?.user?.host ?? '')) return true;

	const renote = note.renote as MiNote | Packed<'Note'> | null | undefined;
	if (renote != null) {
		if (blockedInstances.has((renote as MiNote).replyUserHost ?? renote.reply?.user?.host ?? '')) return true;
		if (blockedInstances.has((renote as MiNote).renoteUserHost ?? renote.renote?.user?.host ?? '')) return true;
	}

	return false;
}

export function isUserFromBlockedInstance(notif: Packed<'Notification'>, blockedInstances: Set<string>): boolean {
	if (blockedInstances.has(notif.user?.host ?? '')) return true;
	if ('note' in notif && notif.note != null && isInstanceBlocked(notif.note, blockedInstances)) return true;

	return false;
}
