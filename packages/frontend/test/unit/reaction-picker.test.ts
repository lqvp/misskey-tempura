/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import type * as Misskey from 'misskey-js';

const popupMock = vi.hoisted(() => vi.fn());

vi.mock('@/os.js', () => ({
	popup: popupMock,
}));

vi.mock('@/preferences.js', async () => {
	const { ref } = await import('vue');
	return {
		prefer: {
			r: {
				emojiPaletteForReaction: ref(null),
				emojiPalettes: ref([{ emojis: [] }]),
			},
		},
	};
});

vi.mock('@/components/MkEmojiPickerDialog.vue', () => ({
	default: {},
}));

import { reactionPicker } from '@/utility/reaction-picker.js';

describe('reactionPicker', () => {
	test('releases the target note after the picker closes', () => {
		const note = { id: 'note1' } as Misskey.entities.Note;
		const anchor = document.createElement('button');
		reactionPicker.init();
		reactionPicker.show(anchor, note);

		expect(popupMock).toHaveBeenCalledOnce();
		const props = popupMock.mock.calls[0][1] as {
			anchorElement: { value: HTMLElement | null };
			targetNote: { value: Misskey.entities.Note | null };
		};
		const callbacks = popupMock.mock.calls[0][2] as {
			close: () => void;
			closed: () => void;
		};
		expect(props.targetNote.value).toBe(note);

		callbacks.close();
		callbacks.closed();

		expect(props.anchorElement.value).toBeNull();
		expect(props.targetNote.value).toBeNull();
	});
});
