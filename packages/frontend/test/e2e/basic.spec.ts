/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test, expect } from './fixtures.js';
import {
	// const
	ADMIN_SETUP_PASSWORD, BASE_URL,
	// locator helper
	locateMkInput, locateMkSwitch, locateMkTextarea,
	// utils
	registerUser, resetState, visitHome, closeUserSetupDialog, postNote, api,
	acceptSignupRules, acceptSignupInviteCheck, createInvitationCode,
	// page utils
	waitApiResponse, signIn,
} from './utils.js';
import type { RegisteredUser } from './utils.js';

test.describe('Before setup instance', () => {
	test.beforeEach(async ({ request }) => {
		await resetState();
	});

	test('successfully loads', async ({ page }) => {
		await visitHome(page);
	});

	test('setup instance', async ({ page }) => {
		await visitHome(page);

		await locateMkInput(page, 'admin-initial-password').fill(ADMIN_SETUP_PASSWORD);
		await locateMkInput(page, 'admin-username').fill('admin');
		await locateMkInput(page, 'admin-password').fill('admin1234');

		const signupResponse = waitApiResponse(page, '/api/admin/accounts/create');
		await page.getByTestId('admin-ok').click();
		await signupResponse;

		await page.getByTestId('next').click();
		await locateMkInput(page, 'server-setup-server-name').fill('Testskey');
		const updateMetaResponse = waitApiResponse(page, '/api/admin/update-meta');
		await page.getByTestId('server-setup-wizard-apply').click();
		await updateMetaResponse;
	});
});

test.describe('After setup instance', () => {
	let invitationCode: string;

	test.beforeEach(async () => {
		await resetState();
		const admin = await registerUser('admin', 'pass', true);
		// fork では disableRegistration が既定で true なので、実在する招待コードが必要
		invitationCode = await createInvitationCode(admin.token);
	});

	test('successfully loads', async ({ page }) => {
		await visitHome(page);
	});

	test('signup', async ({ page }) => {
		await visitHome(page);

		await page.getByTestId('signup').click();
		await page.getByTestId('signup-rules-continue').waitFor({ state: 'visible' });
		test.expect(await page.getByTestId('signup-rules-continue').isDisabled()).toBeTruthy();

		await locateMkSwitch(page, 'signup-rules-notes-agree').click();
		await page.getByTestId('modal-dialog-ok').click();
		await page.getByTestId('signup-rules-continue').click();

		// fork固有の招待コード確認ステップ
		await acceptSignupInviteCheck(page, invitationCode);

		test.expect(await page.getByTestId('signup-submit').isDisabled()).toBeTruthy();
		await locateMkInput(page, 'signup-username').fill('alice');
		test.expect(await page.getByTestId('signup-submit').isDisabled()).toBeTruthy();
		await locateMkInput(page, 'signup-password').fill('alice1234');
		test.expect(await page.getByTestId('signup-submit').isDisabled()).toBeTruthy();
		await locateMkInput(page, 'signup-password-retype').fill('alice1234');
		test.expect(await page.getByTestId('signup-submit').isDisabled()).toBeFalsy();

		const signupResponse = waitApiResponse(page, '/api/signup');
		await page.getByTestId('signup-submit').click();
		await signupResponse;
	});

	test('signup with duplicated username', async ({ page }) => {
		await registerUser('alice', 'alice1234');
		await visitHome(page);

		await page.getByTestId('signup').click();
		await acceptSignupRules(page);
		await acceptSignupInviteCheck(page, invitationCode);

		await locateMkInput(page, 'signup-username').fill('alice');
		await locateMkInput(page, 'signup-password').fill('alice1234');
		await locateMkInput(page, 'signup-password-retype').fill('alice1234');
		test.expect(await page.getByTestId('signup-submit').isDisabled()).toBeTruthy();
	});
});

test.describe('After user signup', () => {
	let admin: RegisteredUser;
	let alice: RegisteredUser;

	test.beforeEach(async () => {
		await resetState();
		admin = await registerUser('admin', 'pass', true);
		alice = await registerUser('alice', 'alice1234');
	});

	test('successfully loads', async ({ page }) => {
		await visitHome(page);
	});

	test('signin', async ({ page }) => {
		await visitHome(page);

		await page.getByTestId('signin').click();

		await page.getByTestId('signin-page-input').waitFor({ state: 'visible', timeout: 10000 });
		await locateMkInput(page, 'signin-username').fill('alice');
		// Enterキーで続行できるかどうかの確認も兼ねる
		await page.keyboard.press('Enter');

		await page.getByTestId('signin-page-password').waitFor({ state: 'visible', timeout: 10000 });
		await locateMkInput(page, 'signin-password').fill('alice1234');

		const signinResponse = waitApiResponse(page, '/api/signin-flow');
		// Enterキーで続行できるかどうかの確認も兼ねる
		await page.keyboard.press('Enter');
		await signinResponse;
	});

	test('suspend', async ({ page }) => {
		await page.request.post(`${BASE_URL}/api/admin/suspend-user`, {
			data: {
				i: admin.token,
				userId: alice.id,
			},
		});

		await visitHome(page);

		await page.getByTestId('signin').click();

		await page.getByTestId('signin-page-input').waitFor({ state: 'visible', timeout: 10000 });
		await locateMkInput(page, 'signin-username').fill('alice');
		await page.keyboard.press('Enter');

		// UIの言語がテスト環境のロケールに依存しないよう、英語・日本語どちらの文言でも検出する
		await page.getByText(/This account has been suspended due to|このアカウントは、サーバーの利用規約に違反/).waitFor({ timeout: 10000 });
	});
});

test.describe('After user signed in', () => {
	test.beforeEach(async ({ page }) => {
		await resetState();
		await registerUser('admin', 'pass', true);
		await registerUser('alice', 'alice1234');
		await signIn(page, 'alice', 'alice1234');
	});

	test('successfully loads', async ({ page }) => {
		// 表示に時間がかかるのでデフォルト秒数だとタイムアウトする
		await page.getByTestId('user-setup-continue').waitFor({ state: 'visible', timeout: 30000 });
	});

	test('account setup wizard', async ({ page }) => {
		// 表示に時間がかかるのでデフォルト秒数だとタイムアウトする
		await page.getByTestId('user-setup-continue').click({ timeout: 30000 });

		await locateMkInput(page, 'user-setup-user-name').fill('ありす');
		await locateMkTextarea(page, 'user-setup-user-description').fill('ほげ');
		// TODO: アイコン設定のテスト
		await page.getByTestId('user-setup-continue').click();
		await page.getByTestId('user-setup-privacy').waitFor({ state: 'visible' });

		// プライバシー設定
		await page.getByTestId('user-setup-continue').click();
		await page.getByTestId('user-setup-follow').waitFor({ state: 'visible' });

		// フォロー設定
		await page.getByTestId('user-setup-continue').click();
		await page.getByTestId('user-setup-push-notification').waitFor({ state: 'visible' });

		// プッシュ通知設定
		await page.getByTestId('user-setup-continue').click();
		await page.getByTestId('user-setup-done').waitFor({ state: 'visible' });

		// 完了
		await page.getByTestId('user-setup-complete').click();
		await page.getByTestId('user-setup-dialog').waitFor({ state: 'hidden' });
	});
});

test.describe('After user setup', () => {
	let admin: RegisteredUser;

	test.beforeEach(async ({ page }) => {
		await resetState();
		admin = await registerUser('admin', 'pass', true);
		await registerUser('alice', 'alice1234');
		await signIn(page, 'alice', 'alice1234');

		await closeUserSetupDialog(page);
	});

	test('note', async ({ page }) => {
		await postNote(page, 'Hello, Misskey!');
	});

	test('cancelling during a multipart upload does not complete or post the note', async ({ page }) => {
		await api(BASE_URL, 'admin/roles/update-default-policies', {
			i: admin.token,
			policies: { maxFileSizeMb: 200 },
		});
		await page.reload();
		const userSetupClose = page.locator('[data-testid="user-setup-dialog"] [data-testid="modal-window-close"]');
		if (await userSetupClose.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false)) {
			await userSetupClose.click();
			await page.getByTestId('modal-dialog-ok').click();
		}

		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'misskey-upload-test-'));
		const largeFilePath = path.join(dir, 'large.bin');
		const fd = fs.openSync(largeFilePath, 'w');
		fs.ftruncateSync(fd, 96 * 1024 * 1024);
		fs.closeSync(fd);

		let partRequests = 0;
		let completeRequests = 0;
		let abortRequests = 0;
		let noteCreateRequests = 0;

		try {
			await page.route('**/api/drive/files/create-multipart-upload', route => route.fulfill({ json: { id: 'upload-id' } }));
			await page.route('**/api/drive/files/upload-multipart-part', async route => {
				partRequests++;
				await new Promise(resolve => setTimeout(resolve, 600));
				await route.fulfill({ json: {} });
			});
			await page.route('**/api/drive/files/complete-multipart-upload', route => {
				completeRequests++;
				return route.fulfill({ json: { id: 'uploaded-file' } });
			});
			await page.route('**/api/drive/files/abort-multipart-upload', route => {
				abortRequests++;
				return route.fulfill({ json: {} });
			});
			await page.route('**/api/notes/create', route => {
				noteCreateRequests++;
				return route.fulfill({ status: 400, json: { error: { message: 'test', code: 'TEST', id: 'test' } } });
			});

			await page.getByTestId('open-post-form').click();
			await page.getByTestId('post-form-text').fill('cancel while uploading');

			const fileChooserPromise = page.waitForEvent('filechooser');
			await page.locator('button:has(.ti-photo-plus)').click();
			const fileChooser = await fileChooserPromise;
			await fileChooser.setFiles(largeFilePath);

			await expect(page.getByTestId('post-form-submit')).toBeEnabled();
			await page.getByTestId('post-form-submit').click();
			await expect.poll(() => partRequests).toBeGreaterThan(0);
			await page.keyboard.press('Escape');
			await page.getByTestId('modal-dialog-ok').click();
			await page.waitForTimeout(1500);

			expect(completeRequests).toBe(0);
			expect(noteCreateRequests).toBe(0);
			expect(abortRequests).toBe(1);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test('open note form with hotkey', async ({ page }) => {
		await page.getByTestId('open-post-form').waitFor({ state: 'visible' });
		await page.keyboard.press('KeyN');
		await page.getByTestId('post-form-text').waitFor({ state: 'visible' });
		await page.keyboard.press('Escape');
		await page.getByTestId('post-form-text').waitFor({ state: 'hidden' });
	});
});

// TODO: 投稿フォームの公開範囲指定のテスト
// TODO: 投稿フォームのファイル添付のテスト
// TODO: 投稿フォームのハッシュタグ保持フィールドのテスト
