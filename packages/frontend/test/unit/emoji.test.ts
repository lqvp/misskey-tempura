/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, test, assert, afterEach, expect, vi } from 'vitest';
import { render, cleanup, type RenderResult } from '@testing-library/vue';
import { preferState } from '../setup.unit.js';
import { getEmojiName } from '@@/js/emojilist.js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import MkEmoji from '@/components/global/MkEmoji.vue';

describe('Emoji', () => {
	const renderEmoji = (emoji: string): RenderResult => {
		return render(MkEmoji, {
			props: { emoji },
			global: { directives, components },
		});
	};

	afterEach(() => {
		cleanup();
		preferState.emojiStyle = '';
	});

	describe('MkEmoji', () => {
		test('Should render selector-less heart with color in native mode', async () => {
			preferState.emojiStyle = 'native';
			const mkEmoji = await renderEmoji('\u2764'); // monochrome heart
			assert.ok(mkEmoji.queryByText('\u2764\uFE0F')); // colored heart
			assert.ok(!mkEmoji.queryByText('\u2764'));
		});
	});

	describe('Emoji list', () => {
		test('Should get the name of the heart', async () => {
			assert.strictEqual(await getEmojiName('\u2764'), 'heart');
		});

		test('Should retry loading after a failure', async () => {
			vi.resetModules();
			let attempts = 0;
			vi.doMock('@@/js/emojilist-data.js', async () => {
				attempts++;
				if (attempts === 1) throw new Error('failed to load emojilist');
				return await vi.importActual('@@/js/emojilist-data.js');
			});

			try {
				const { loadEmojilist } = await import('@@/js/emojilist.js');
				await expect(loadEmojilist()).rejects.toThrow();
				expect(attempts).toBe(1);
				const data = await loadEmojilist();
				expect(attempts).toBe(2);
				expect(data.emojilist.length).toBeGreaterThan(0);
				expect(loadEmojilist()).toBe(loadEmojilist());
			} finally {
				vi.doUnmock('@@/js/emojilist-data.js');
				vi.resetModules();
			}
		});
	});
});
