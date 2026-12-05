/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test, vi } from 'vitest';
import type * as Misskey from 'misskey-js';

const osMock = vi.hoisted(() => ({
	post: vi.fn(),
	popupMenu: vi.fn(),
}));

vi.mock('@/os.js', () => osMock);
vi.mock('@/i18n.js', () => ({
	i18n: {
		ts: {
			quote: '引用',
			inChannelQuote: 'チャンネル内引用',
		},
	},
}));

import { directQuote } from '@tempura/frontend/utility/direct-quote.js';

function createChannelNote(allowRenoteToExternal: boolean) {
	return {
		id: 'note-id',
		channelId: 'channel-id',
		channel: {
			id: 'channel-id',
			name: 'channel',
			allowRenoteToExternal,
		},
	} as Misskey.entities.Note;
}

describe('directQuote', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	test('offers external and in-channel quote choices when both are available', () => {
		const note = createChannelNote(true);
		const anchorElement = document.createElement('button');

		directQuote({ note, anchorElement });

		expect(osMock.popupMenu).toHaveBeenCalledOnce();
		const [menu, anchor] = osMock.popupMenu.mock.calls[0];
		expect(anchor).toBe(anchorElement);
		expect(menu).toHaveLength(2);

		menu[0].action();
		expect(osMock.post.mock.calls[0][0]).not.toHaveProperty('channel');
		expect(osMock.post).toHaveBeenLastCalledWith({ renote: note });

		menu[1].action();
		expect(osMock.post).toHaveBeenLastCalledWith({ renote: note, channel: note.channel });
		expect(osMock.post).toHaveBeenCalledTimes(2);
	});

	test('quotes directly inside channels that disallow external renotes', () => {
		const note = createChannelNote(false);

		directQuote({ note, anchorElement: document.createElement('button') });

		expect(osMock.popupMenu).not.toHaveBeenCalled();
		expect(osMock.post).toHaveBeenCalledWith({ renote: note, channel: note.channel });
	});

	test('keeps external quote behavior when no footer anchor is available', () => {
		const note = createChannelNote(true);

		directQuote({ note });

		expect(osMock.popupMenu).not.toHaveBeenCalled();
		expect(osMock.post.mock.calls[0][0]).not.toHaveProperty('channel');
	});
});
