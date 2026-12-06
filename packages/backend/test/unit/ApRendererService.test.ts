/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as assert from 'assert';
import { describe, test, vi } from 'vitest';

import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import type { MiEmoji } from '@/models/Emoji.js';

function createRendererService(emoji: MiEmoji | null, localEmoji: MiEmoji | null = null): ApRendererService {
	return new ApRendererService(
		{ url: 'https://a.test', host: 'a.test' } as never,
		undefined as never,
		undefined as never,
		undefined as never,
		undefined as never,
		undefined as never,
		undefined as never,
		{ findOneBy: vi.fn().mockResolvedValue(emoji) } as never,
		{
			localEmojisCache: {
				fetch: vi.fn().mockResolvedValue(new Map()),
			},
			getEmojiByName: vi.fn().mockResolvedValue(localEmoji),
		} as never,
		undefined as never,
		undefined as never,
		undefined as never,
		undefined as never,
		undefined as never,
		undefined as never,
		undefined as never,
		undefined as never,
	);
}

describe('ApRendererService', () => {
	describe('renderLike', () => {
		test('リモートカスタム絵文字は送信側参照ショートコードに包んで配送する', async () => {
			const emoji = {
				id: 'reftest0001',
				name: 'remote_emoji',
				host: 'b.test',
				uri: 'https://b.test/emojis/remote_emoji',
				category: null,
				aliases: [],
				updatedAt: new Date('2026-01-01T00:00:00Z'),
				type: 'image/png',
				publicUrl: 'https://b.test/files/emoji.png',
				originalUrl: 'https://b.test/files/emoji.png',
				license: null,
				localOnly: false,
				isSensitive: false,
				roleIdsThatCanBeUsedThisEmojiAsReaction: [],
			} as MiEmoji;
			const service = createRendererService(emoji);

			const like = await service.renderLike({
				id: 'reaction-id',
				userId: 'user-id',
				noteId: 'note-id',
				reaction: ':remote_emoji@b.test:',
			} as never, { uri: 'https://b.test/notes/note-id' });

			assert.strictEqual(like.content, ':re_reftest0001:');
			assert.strictEqual(like._misskey_reaction, ':re_reftest0001:');
			assert.strictEqual(Array.isArray(like.tag), true);
			if (Array.isArray(like.tag)) {
				assert.strictEqual(like.tag[0]?.name, ':re_reftest0001:');
				assert.strictEqual(like.tag[0]?.id, 'https://a.test/emojis/re_reftest0001');
			}
		});

		test('ローカルカスタム絵文字は従来通り同じ表記を入れる', async () => {
			const service = createRendererService(null);

			const like = await service.renderLike({
				id: 'reaction-id',
				userId: 'user-id',
				noteId: 'note-id',
				reaction: ':local_emoji:',
			} as never, { uri: null });

			assert.strictEqual(like.content, ':local_emoji:');
			assert.strictEqual(like._misskey_reaction, ':local_emoji:');
		});

		test('ローカル絵文字キャッシュが古くてもDB参照でEmojiタグを配送する', async () => {
			const emoji = {
				id: 'emoji-id',
				name: 'local_emoji',
				host: null,
				uri: null,
				category: null,
				aliases: [],
				updatedAt: new Date('2026-01-01T00:00:00Z'),
				type: 'image/png',
				publicUrl: 'https://a.test/files/emoji.png',
				originalUrl: 'https://a.test/files/emoji.png',
				license: null,
				localOnly: false,
				isSensitive: false,
				roleIdsThatCanBeUsedThisEmojiAsReaction: [],
			} as MiEmoji;
			const service = createRendererService(null, emoji);

			const like = await service.renderLike({
				id: 'reaction-id',
				userId: 'user-id',
				noteId: 'note-id',
				reaction: ':local_emoji:',
			} as never, { uri: null });

			assert.strictEqual(Array.isArray(like.tag), true);
			if (Array.isArray(like.tag)) {
				assert.strictEqual(like.tag[0]?.name, ':local_emoji:');
			}
		});
	});
});
