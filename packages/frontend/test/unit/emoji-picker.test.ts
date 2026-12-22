/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import MkEmojiPicker from '@/components/MkEmojiPicker.vue';

const { loadEmojilistMock } = vi.hoisted(() => ({
	loadEmojilistMock: vi.fn(),
}));

vi.mock('@@/js/emojilist.js', () => ({
	loadEmojilist: loadEmojilistMock,
	unicodeEmojiCategories: ['face'],
	getEmojiName: vi.fn(),
}));

vi.mock('@/custom-emojis.js', async () => {
	const { computed, markRaw, shallowRef } = await import('vue');
	const customEmoji = {
		name: 'tempura_cat',
		aliases: ['cat'],
		category: null,
		url: 'https://example.com/tempura_cat.png',
	};
	return {
		customEmojis: shallowRef([customEmoji]),
		customEmojiCategories: computed(() => markRaw([null])),
		customEmojisMap: new Map([[customEmoji.name, customEmoji]]),
	};
});

vi.mock('@/preferences.js', async () => {
	const { ref } = await import('vue');
	return {
		prefer: {
			r: {
				emojiPickerScale: ref(2),
				emojiPickerWidth: ref(2),
				emojiPickerHeight: ref(2),
			},
			s: {
				animation: false,
			},
		},
	};
});

vi.mock('@/store.js', async () => {
	const { ref } = await import('vue');
	return {
		store: {
			r: {
				recentlyUsedEmojis: ref([]),
			},
			s: {
				recentlyUsedEmojis: [],
				additionalUnicodeEmojiIndexes: {},
			},
			set: vi.fn(),
		},
	};
});

vi.mock('@/os.js', () => ({ popup: vi.fn() }));
vi.mock('@/router.js', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/i.js', () => ({ $i: null }));
vi.mock('@/utility/haptic.js', () => ({ haptic: vi.fn() }));
vi.mock('@/utility/touch.js', () => ({ isTouchUsing: false }));
vi.mock('@/utility/device-kind.js', () => ({ deviceKind: 'desktop' }));
vi.mock('@/utility/check-reaction-permissions.js', () => ({ checkReactionPermissions: () => true }));
vi.mock('@/components/MkEmojiPicker.section.vue', async () => {
	const { defineComponent, h } = await import('vue');
	return { default: defineComponent({ setup: () => () => h('div') }) };
});
vi.mock('@/components/MkRippleEffect.vue', () => ({ default: {} }));

const renderPicker = () => render(MkEmojiPicker, {
	global: {
		stubs: {
			MkCustomEmoji: true,
			MkEmoji: true,
		},
		directives: {
			tooltip: {},
		},
	},
});

function getInput(view: ReturnType<typeof renderPicker>): HTMLInputElement {
	const input = view.container.querySelector('input');
	if (input == null) throw new Error('emoji picker input not found');
	return input;
}

describe('MkEmojiPicker', () => {
	afterEach(() => {
		cleanup();
		loadEmojilistMock.mockReset();
	});

	test('chooses a displayed custom emoji candidate on Enter when Unicode data fails to load', async () => {
		const pending = Promise.withResolvers<never>();
		loadEmojilistMock.mockReturnValue(pending.promise);
		const view = renderPicker();
		const input = getInput(view);

		await fireEvent.update(input, 'cat');
		await fireEvent.keyDown(input, { key: 'Enter' });
		pending.reject(new Error('failed to load emojilist'));
		await pending.promise.catch(() => {});

		await waitFor(() => {
			expect(view.emitted('chosen')).toEqual([[":tempura_cat:"]]);
		});
	});

	test('does not choose the custom candidate after the pending input is cancelled', async () => {
		const pending = Promise.withResolvers<never>();
		loadEmojilistMock.mockReturnValue(pending.promise);
		const view = renderPicker();
		const input = getInput(view);

		await fireEvent.update(input, 'cat');
		await fireEvent.keyDown(input, { key: 'Enter' });
		await fireEvent.update(input, 'dog');
		pending.reject(new Error('failed to load emojilist'));
		await pending.promise.catch(() => {});

		expect(view.emitted('chosen')).toBeUndefined();
	});

	test('retries loading Unicode data on Enter after an initial failure', async () => {
		const unicodeEmoji = { name: 'cat', char: '🐈', category: 'face' };
		const emojiData = {
			emojilist: [unicodeEmoji],
			emojiCharByCategory: new Map([['face', ['🐈']]]),
			getUnicodeEmoji: (char: string) => char === '🐈' ? unicodeEmoji : undefined,
		};
		loadEmojilistMock
			.mockRejectedValueOnce(new Error('failed to load emojilist'))
			.mockResolvedValueOnce(emojiData);
		const view = renderPicker();
		const input = getInput(view);

		await waitFor(() => expect(loadEmojilistMock).toHaveBeenCalledTimes(1));
		await fireEvent.update(input, 'cat');
		await fireEvent.keyDown(input, { key: 'Enter' });

		await waitFor(() => {
			expect(view.emitted('chosen')).toEqual([['🐈']]);
		});
	});
});
