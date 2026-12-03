/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { beforeAll, describe, test } from 'vitest';
import { api, post, signup } from '../utils.js';
import type * as misskey from 'misskey-js';

type VisibilityCase = {
	label: string;
	note: () => misskey.entities.Note;
	show: 'visible' | 'hidden' | 'restricted-by-user';
	reactions: 'ok' | 'no-such-note';
	signedInShow: 'visible' | 'hidden';
};

// endpoint × 匿名状態 × 作者設定/公開範囲の真理値表。
// policy 層への移行で外部挙動(status/error shape/pack済み表現)を変えないことを固定する。
describe('visitor note access truth table', () => {
	let admin: misskey.entities.SignupResponse;
	let viewer: misskey.entities.SignupResponse;
	let unrestricted: misskey.entities.SignupResponse;
	let requireSignin: misskey.entities.SignupResponse;
	let hidePublic: misskey.entities.SignupResponse;
	let hideHome: misskey.entities.SignupResponse;

	let unrestrictedPublic: misskey.entities.Note;
	let unrestrictedHome: misskey.entities.Note;
	let unrestrictedFollowers: misskey.entities.Note;
	let unrestrictedLocalOnly: misskey.entities.Note;
	let requireSigninPublic: misskey.entities.Note;
	let hidePublicPublic: misskey.entities.Note;
	let hidePublicHome: misskey.entities.Note;
	let hideHomePublic: misskey.entities.Note;
	let hideHomeHome: misskey.entities.Note;

	const errorCode = (body: unknown): string | undefined => (body as { error?: { code?: string } }).error?.code;

	beforeAll(async () => {
		admin = await signup({ username: 'matrix_admin' });
		await api('admin/update-meta', {
			ugcVisibilityForVisitor: 'all',
			allowAnonymousReactions: true,
		}, admin);

		viewer = await signup({ username: 'matrix_viewer' });
		unrestricted = await signup({ username: 'matrix_open' });
		requireSignin = await signup({ username: 'matrix_signin' });
		hidePublic = await signup({ username: 'matrix_hidepub' });
		hideHome = await signup({ username: 'matrix_hidehome' });

		unrestrictedPublic = await post(unrestricted, { text: 'matrix open public' });
		unrestrictedHome = await post(unrestricted, { text: 'matrix open home', visibility: 'home' });
		unrestrictedFollowers = await post(unrestricted, { text: 'matrix open followers', visibility: 'followers' });
		unrestrictedLocalOnly = await post(unrestricted, { text: 'matrix open local', localOnly: true });
		requireSigninPublic = await post(requireSignin, { text: 'matrix signin public' });
		hidePublicPublic = await post(hidePublic, { text: 'matrix hidepub public' });
		hidePublicHome = await post(hidePublic, { text: 'matrix hidepub home', visibility: 'home' });
		hideHomePublic = await post(hideHome, { text: 'matrix hidehome public' });
		hideHomeHome = await post(hideHome, { text: 'matrix hidehome home', visibility: 'home' });

		await api('i/update', { requireSigninToViewContents: true }, requireSignin);
		await api('i/update', { hidePublicNotes: true }, hidePublic);
		await api('i/update', { hideHomeNotes: true }, hideHome);
	}, 1000 * 60 * 2);

	const cases: VisibilityCase[] = [
		{ label: '制限なし public', note: () => unrestrictedPublic, show: 'visible', reactions: 'ok', signedInShow: 'visible' },
		{ label: '制限なし home', note: () => unrestrictedHome, show: 'visible', reactions: 'ok', signedInShow: 'visible' },
		{ label: '制限なし followers', note: () => unrestrictedFollowers, show: 'hidden', reactions: 'no-such-note', signedInShow: 'hidden' },
		{ label: '制限なし localOnly', note: () => unrestrictedLocalOnly, show: 'hidden', reactions: 'no-such-note', signedInShow: 'visible' },
		{ label: 'requireSignin public', note: () => requireSigninPublic, show: 'restricted-by-user', reactions: 'no-such-note', signedInShow: 'visible' },
		{ label: 'hidePublic public', note: () => hidePublicPublic, show: 'hidden', reactions: 'no-such-note', signedInShow: 'visible' },
		{ label: 'hidePublic home', note: () => hidePublicHome, show: 'visible', reactions: 'ok', signedInShow: 'visible' },
		{ label: 'hideHome public', note: () => hideHomePublic, show: 'visible', reactions: 'ok', signedInShow: 'visible' },
		{ label: 'hideHome home', note: () => hideHomeHome, show: 'hidden', reactions: 'no-such-note', signedInShow: 'visible' },
	];

	for (const c of cases) {
		test(`notes/show anonymous: ${c.label}`, async () => {
			const res = await api('notes/show', { noteId: c.note().id });
			if (c.show === 'restricted-by-user') {
				assert.strictEqual(res.status, 400);
				assert.strictEqual(errorCode(res.body), 'CONTENT_RESTRICTED_BY_USER');
			} else {
				assert.strictEqual(res.status, 200);
				assert.strictEqual(Boolean((res.body as misskey.entities.Note).isHidden), c.show === 'hidden');
				if (c.show === 'visible') assert.ok((res.body as misskey.entities.Note).text);
			}
		});

		test(`notes/reactions anonymous: ${c.label}`, async () => {
			const res = await api('notes/reactions', { noteId: c.note().id });
			if (c.reactions === 'ok') {
				assert.strictEqual(res.status, 200);
				assert.ok(Array.isArray(res.body));
			} else {
				assert.strictEqual(res.status, 400);
				assert.strictEqual(errorCode(res.body), 'NO_SUCH_NOTE');
			}
		});

		test(`notes/show signed-in non-author: ${c.label}`, async () => {
			const res = await api('notes/show', { noteId: c.note().id }, viewer);
			assert.strictEqual(res.status, 200);
			assert.strictEqual(Boolean((res.body as misskey.entities.Note).isHidden), c.signedInShow === 'hidden');
			if (c.signedInShow === 'visible') assert.ok((res.body as misskey.entities.Note).text);
		});
	}
});
