/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { getAppearNote } from '@/utility/get-appear-note.js';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';

export function directQuote(props: {
	note: Misskey.entities.Note;
	mock?: boolean;
	anchorElement?: HTMLElement;
}) {
	const appearNote = getAppearNote(props.note);
	if (appearNote?.channel?.allowRenoteToExternal && props.anchorElement != null) {
		return os.popupMenu([{
			icon: 'ti ti-quote',
			text: i18n.ts.quote,
			action: () => os.post({ renote: appearNote }),
		}, {
			icon: 'ti ti-quote',
			text: i18n.ts.inChannelQuote,
			action: () => os.post({ renote: appearNote, channel: appearNote.channel }),
		}], props.anchorElement);
	}

	const channel = appearNote?.channel != null && !appearNote.channel.allowRenoteToExternal ? appearNote.channel : undefined;
	return os.post(channel == null ? {
		renote: appearNote,
	} : {
		renote: appearNote,
		channel,
	});
}
