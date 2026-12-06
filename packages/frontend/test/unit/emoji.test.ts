/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, test, assert, afterEach } from 'vitest';
import { render, cleanup, type RenderResult } from '@testing-library/vue';
import { preferState } from '../setup.unit.js';
import { getEmojiName } from '@@/js/emojilist.js';
import { getRemoteEmojiReferenceTarget } from '@@/js/emoji-name.js';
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

	describe('remote emoji references', () => {
		test('Should resolve each reference target explicitly even when image URLs collide', () => {
			const emojiUrls = {
				re_firstremote001: 'https://example.com/same.png',
				're_firstremote001@first@example.com': 'https://example.com/same.png',
				re_secondremote001: 'https://example.com/same.png',
				're_secondremote001@second@example.com': 'https://example.com/same.png',
			};

			assert.deepStrictEqual(getRemoteEmojiReferenceTarget(emojiUrls, 're_firstremote001'), {
				name: 'first',
				host: 'example.com',
			});
			assert.deepStrictEqual(getRemoteEmojiReferenceTarget(emojiUrls, 're_secondremote001'), {
				name: 'second',
				host: 'example.com',
			});
		});
	});

	describe('Emoji list', () => {
		test('Should get the name of the heart', () => {
			assert.strictEqual(getEmojiName('\u2764'), 'heart');
		});
	});
});
