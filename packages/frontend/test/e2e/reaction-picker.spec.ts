/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Client } from 'pg';
import { test, expect } from './fixtures.js';
import {
	BASE_URL,
	api,
	resetState,
	registerUser,
	signIn,
	closeUserSetupDialog,
	waitApiResponse,
} from './utils.js';

const TEST_EMOJI = {
	id: 'pickerremote001',
	name: 'pickerremote',
	host: 'remote.example',
	url: 'https://remote.example/pickerremote.png',
};

async function insertRemoteEmoji(): Promise<void> {
	const client = new Client({
		host: '127.0.0.1',
		port: 54312,
		user: 'postgres',
		password: '',
		database: 'test-misskey',
	});

	try {
		await client.connect();
		await client.query(`
			INSERT INTO emoji (
				id, name, host, category, "originalUrl", "publicUrl", uri, type, aliases, license,
				"localOnly", "isSensitive", "roleIdsThatCanBeUsedThisEmojiAsReaction"
			) VALUES (
				$1, $2, $3, NULL, $4, $4, NULL, NULL, '{}'::varchar[], NULL,
				false, false, '{}'::varchar[]
			)
		`, [TEST_EMOJI.id, TEST_EMOJI.name, TEST_EMOJI.host, TEST_EMOJI.url]);
	} finally {
		await client.end().catch(() => undefined);
	}
}

test.describe('reaction picker remote emoji search', () => {
	test.beforeEach(async () => {
		await resetState();
		await insertRemoteEmoji();
		await registerUser('admin', 'pass', true);
		const alice = await registerUser('alice', 'alice1234');
		await api(BASE_URL, 'notes/create', {
			i: alice.token,
			text: 'reaction picker remote emoji target',
		});
	});

	test('searches a remote emoji and uses it as a reaction', async ({ page }) => {
		await signIn(page, 'alice', 'alice1234');
		await closeUserSetupDialog(page);

		await expect(page.getByText('reaction picker remote emoji target')).toBeVisible();
		await page.locator('button:has(i.ti-mood-plus)').first().click();

		const searchInput = page.locator('.omfetrab input.search');
		await expect(searchInput).toBeVisible();

		const searchResponse = waitApiResponse(page, '/api/remote-emojis/search');
		await searchInput.fill(TEST_EMOJI.name);
		await searchResponse;

		const remoteRow = page.locator(`button.remoteRow[title=":${TEST_EMOJI.name}@${TEST_EMOJI.host}:"]`);
		await expect(remoteRow).toBeVisible();

		const reactionResponse = waitApiResponse(page, '/api/notes/reactions/create');
		await remoteRow.click();
		await reactionResponse;

		await expect(page.locator(`img[alt=":${TEST_EMOJI.name}@${TEST_EMOJI.host}:"]`).first()).toBeVisible();
	});
});
