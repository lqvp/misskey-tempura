/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import EmojiEndpoint from '@/server/api/endpoints/emoji.js';

describe('emoji endpoint reference fallback', () => {
	test('bare reference names resolve to the referenced remote cache row', async () => {
		const remoteEmoji = { id: 'pickerremote001', name: 'pickerremote', host: 'remote.example' };
		const emojisRepository = {
			findOneBy: vi.fn().mockResolvedValue(null),
			findOneOrFail: vi.fn(),
		};
		const customEmojiService = {
			resolveRemoteEmojiReference: vi.fn().mockResolvedValue(remoteEmoji),
		};
		const endpoint = new EmojiEndpoint(emojisRepository as any, {
			packDetailed: (emoji: unknown) => emoji,
		} as any, customEmojiService as any);

		await expect(endpoint.exec({ name: 're_pickerremote001' }, null, null)).resolves.toBe(remoteEmoji);
		expect(customEmojiService.resolveRemoteEmojiReference).toHaveBeenCalledWith('re_pickerremote001');
		expect(emojisRepository.findOneOrFail).not.toHaveBeenCalled();
	});
});
