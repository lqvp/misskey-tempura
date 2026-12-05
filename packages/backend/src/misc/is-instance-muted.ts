/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { MiNote } from '@/models/Note.js';
import type { Packed } from '@/misc/json-schema.js';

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
	if (blockedInstances.size === 0) return false;

	const seenNotes = new Set<Packed<'Note'> | MiNote>();
	const seenNoteIds = new Set<string>();
	const checkNote = (current: Packed<'Note'> | MiNote): boolean => {
		if (typeof current.id === 'string') {
			if (seenNoteIds.has(current.id)) return false;
			seenNoteIds.add(current.id);
		} else {
			if (seenNotes.has(current)) return false;
			seenNotes.add(current);
		}

		if (blockedInstances.has((current as MiNote).userHost ?? current.user?.host ?? '')) return true;
		if (blockedInstances.has((current as MiNote).replyUserHost ?? current.reply?.user?.host ?? '')) return true;
		if (blockedInstances.has((current as MiNote).renoteUserHost ?? current.renote?.user?.host ?? '')) return true;

		const renote = current.renote as MiNote | Packed<'Note'> | null | undefined;
		return renote != null && checkNote(renote);
	};

	return checkNote(note);
}

export function isUserFromBlockedInstance(notif: Packed<'Notification'>, blockedInstances: Set<string>): boolean {
	if (blockedInstances.has(notif.user?.host ?? '')) return true;
	if ('note' in notif && notif.note != null && isInstanceBlocked(notif.note, blockedInstances)) return true;

	return false;
}
