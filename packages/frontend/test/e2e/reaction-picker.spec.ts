/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import type { Page } from 'playwright';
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

const dummyImage = readFileSync(new URL('../../assets/dummy.png', import.meta.url));

async function stubMediaProxy(page: Page): Promise<void> {
	await page.route(/\/proxy\//, async route => {
		await route.fulfill({
			contentType: 'image/png',
			body: dummyImage,
		});
	});
}

const TEST_REMOTE_EMOJI = {
	id: 'pickerremote001',
	name: 'pickerremote',
	host: 'remote.example',
	url: 'http://localhost:61812/client-assets/dummy.png',
};

const TEST_LOCAL_EMOJI = {
	id: 'pickerlocal001',
	name: 'pickerlocal',
	url: 'http://localhost:61812/client-assets/dummy.png',
};

async function insertEmojiFixtures(): Promise<void> {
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
			) VALUES
				($1, $2, $3, NULL, $4, $4, NULL, NULL, '{}'::varchar[], NULL, false, false, '{}'::varchar[]),
				($5, $6, NULL, NULL, $7, $7, NULL, NULL, '{}'::varchar[], NULL, false, false, '{}'::varchar[])
		`, [
			TEST_REMOTE_EMOJI.id,
			TEST_REMOTE_EMOJI.name,
			TEST_REMOTE_EMOJI.host,
			TEST_REMOTE_EMOJI.url,
			TEST_LOCAL_EMOJI.id,
			TEST_LOCAL_EMOJI.name,
			TEST_LOCAL_EMOJI.url,
		]);
	} finally {
		await client.end().catch(() => undefined);
	}
}

test.describe('reaction picker remote emoji search', () => {
	let aliceToken: string;

	test.beforeEach(async () => {
		await resetState();
		await insertEmojiFixtures();
		await registerUser('admin', 'pass', true);
		const alice = await registerUser('alice', 'alice1234');
		aliceToken = alice.token;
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
		await searchInput.click();

		await searchInput.fill(TEST_LOCAL_EMOJI.name);
		await expect(page.locator(`button.item[title="${TEST_LOCAL_EMOJI.name}"]`)).toBeVisible();

		await searchInput.fill('smile');
		await expect(page.locator('button.item[title="smile"]')).toBeVisible();

		const searchResponse = waitApiResponse(page, '/api/remote-emojis/search');
		await searchInput.fill(TEST_REMOTE_EMOJI.name);
		await searchResponse;

		const remoteRow = page.locator(`button.remoteRow[title=":${TEST_REMOTE_EMOJI.name}@${TEST_REMOTE_EMOJI.host}:"]`);
		await expect(remoteRow).toBeVisible();

		const reactionResponse = waitApiResponse(page, '/api/notes/reactions/create');
		await remoteRow.click();
		await reactionResponse;

		await expect(page.getByRole('button', { name: `:${TEST_REMOTE_EMOJI.name}@${TEST_REMOTE_EMOJI.host}: 1` })).toBeVisible();
	});

	test('inserts a remote emoji reference from the note composer picker', async ({ page }) => {
		await stubMediaProxy(page);
		await signIn(page, 'alice', 'alice1234');
		await closeUserSetupDialog(page);

		const understoodButton = page.getByRole('button', { name: 'わかった', exact: true }).last();
		if (await understoodButton.isVisible()) {
			await understoodButton.click();
		}
		await page.getByTestId('open-post-form').click();

		const textArea = page.getByTestId('post-form-text');
		await expect(textArea).toBeVisible();
		await textArea.click();
		await page.locator('button:has(i.ti-mood-happy)').first().click();

		const searchInput = page.locator('.omfetrab input.search');
		await expect(searchInput).toBeVisible();
		await searchInput.click();

		const searchResponse = waitApiResponse(page, '/api/remote-emojis/search');
		await searchInput.fill(TEST_REMOTE_EMOJI.name);
		await searchResponse;

		const remoteRow = page.locator(`button.remoteRow[title=":${TEST_REMOTE_EMOJI.name}@${TEST_REMOTE_EMOJI.host}:"]`);
		await expect(remoteRow).toBeVisible();
		await remoteRow.click();

		await expect(textArea).toHaveValue(`:re_${TEST_REMOTE_EMOJI.id}:`);

		const created = await api(BASE_URL, 'notes/create', {
			i: aliceToken,
			text: `:re_${TEST_REMOTE_EMOJI.id}:`,
		}) as { createdNote: { id: string } };
		await page.goto(`${BASE_URL}/notes/${created.createdNote.id}`);

		const renderedEmoji = page.locator(`img[alt=":${TEST_REMOTE_EMOJI.name}:"]`).first();
		await expect(renderedEmoji).toBeVisible();
		await expect.poll(async () => await renderedEmoji.evaluate(img => (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0)).toBe(true);
	});
});
