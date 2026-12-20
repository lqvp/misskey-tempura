/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { beforeAll, describe, test } from 'vitest';
import { api, castAsError, initTestDb, origin, port, post, relativeFetch, role, signup } from '../utils.js';
import { MiUser } from '@/models/User.js';
import { MiUserPublickey } from '@/models/UserPublickey.js';
import type * as misskey from 'misskey-js';

const AP = 'application/activity+json';

// 匿名アクセス(未ログインのWeb/署名なしのActivityPub取得)に対して、
// ローカルユーザーの非公開設定が全経路(SSR/OGP・embed・AP note/activity・outbox)で
// 一貫して効くこと。署名済みのリモート取得の分類は
// test/unit/ActivityPubAccessControlService.signature.test.ts で検証する。
describe('visitor anonymous access guarantee', () => {
	let admin: misskey.entities.SignupResponse;
	let alice: misskey.entities.SignupResponse; // 制限なし
	let bob: misskey.entities.SignupResponse; // requireSigninToViewContents
	let carol: misskey.entities.SignupResponse; // hidePublicNotes
	let dave: misskey.entities.SignupResponse; // hideHomeNotes
	let erin: misskey.entities.SignupResponse; // makeNotesHiddenBefore
	let frank: misskey.entities.SignupResponse; // makeNotesFollowersOnlyBefore

	let aliceNote: misskey.entities.Note;
	let aliceSemiPublicNote: misskey.entities.Note;
	let aliceLocalOnlyNote: misskey.entities.Note;
	let bobNote: misskey.entities.Note;
	let carolNote: misskey.entities.Note;
	let daveHomeNote: misskey.entities.Note;
	let davePublicNote: misskey.entities.Note;
	let erinNote: misskey.entities.Note;
	let frankNote: misskey.entities.Note;

	const marker = (label: string) => `anon-test-${label}-${Date.now()}`;

	const apFetch = (path: string) => relativeFetch(path, { headers: { Accept: AP } });

	async function waitForPolicies(user: misskey.entities.SignupResponse, predicate: (policies: any) => boolean): Promise<void> {
		for (let i = 0; i < 100; i++) {
			const me = await api('i', {}, user);
			if (me.status === 200 && predicate((me.body as any).policies)) return;
			await new Promise(x => setTimeout(x, 10));
		}
		assert.fail('timed out waiting for role policies');
	}

	beforeAll(async () => {
		admin = await signup({ username: 'anonadmin' });
		await api('admin/update-meta', {
			federation: 'all',
			// このファイルは endpoint フラグ自体ではなく、公開設定の効果を検証する。
			// endpoint フラグの既定 off に隠れないよう、対象だけ先に有効化する。
			allowAnonymousNotes: true,
			allowAnonymousReplies: true,
			allowAnonymousQuotes: true,
			allowAnonymousRenotes: true,
			allowAnonymousNoteSearchByTag: true,
			allowAnonymousClipsNotes: true,
			allowAnonymousUserNotes: true,
			allowAnonymousUserShow: true,
		}, admin);

		alice = await signup({ username: 'anonalice' });
		bob = await signup({ username: 'anonbob' });
		carol = await signup({ username: 'anoncarol' });
		dave = await signup({ username: 'anondave' });
		erin = await signup({ username: 'anonerin' });
		frank = await signup({ username: 'anonfrank' });

		const semiPublicRole = await role(admin, { name: 'anonCanPublicNonLtl' }, {
			canPublicNonLtlNote: { useDefault: false, priority: 0, value: true },
		});
		await api('admin/roles/assign', { userId: alice.id, roleId: semiPublicRole.id }, admin);
		await waitForPolicies(alice, policies => policies.canPublicNonLtlNote === true);

		aliceNote = await post(alice, { text: marker('alice') });
		aliceSemiPublicNote = await post(alice, { text: marker('alice-semi-public'), visibility: 'public_non_ltl' });
		assert.strictEqual(aliceSemiPublicNote.dontShowOnLtl, true);
		aliceLocalOnlyNote = await post(alice, { text: marker('alice-local'), localOnly: true });
		await api('i/pin', { noteId: aliceSemiPublicNote.id }, alice);
		bobNote = await post(bob, { text: marker('bob') });
		carolNote = await post(carol, { text: marker('carol') });
		daveHomeNote = await post(dave, { text: marker('dave-home'), visibility: 'home' });
		davePublicNote = await post(dave, { text: marker('dave-public') });
		erinNote = await post(erin, { text: marker('erin') });
		frankNote = await post(frank, { text: marker('frank') });

		const futureCutoff = Math.floor(Date.now() / 1000) + 3600;
		await api('i/update', { requireSigninToViewContents: true }, bob);
		await api('i/update', { hidePublicNotes: true }, carol);
		await api('i/update', { hideHomeNotes: true }, dave);
		await api('i/update', { makeNotesHiddenBefore: futureCutoff }, erin);
		await api('i/update', { makeNotesFollowersOnlyBefore: futureCutoff }, frank);
	}, 1000 * 60 * 2);

	describe('ActivityPub (署名なしの取得)', () => {
		test('公開ノートは /notes/:id で返る', async () => {
			const res = await apFetch(`notes/${aliceNote.id}`);
			assert.strictEqual(res.status, 200);
		});

		test('public_non_ltl ノートは /notes/:id で返る', async () => {
			const res = await apFetch(`notes/${aliceSemiPublicNote.id}`);
			assert.strictEqual(res.status, 200);
		});

		test('public_non_ltl ノートは /notes/:id/activity でも返る', async () => {
			const res = await apFetch(`notes/${aliceSemiPublicNote.id}/activity`);
			assert.strictEqual(res.status, 200);
		});

		test('requireSigninToViewContents のノートは /notes/:id で 404', async () => {
			assert.strictEqual((await apFetch(`notes/${bobNote.id}`)).status, 404);
		});

		test('requireSigninToViewContents のノートは /notes/:id/activity でも 404', async () => {
			assert.strictEqual((await apFetch(`notes/${bobNote.id}/activity`)).status, 404);
		});

		test('hidePublicNotes のノートは /notes/:id で 404', async () => {
			assert.strictEqual((await apFetch(`notes/${carolNote.id}`)).status, 404);
		});

		test('hideHomeNotes は home ノートを 404、public ノートは返す', async () => {
			assert.strictEqual((await apFetch(`notes/${daveHomeNote.id}`)).status, 404);
			assert.strictEqual((await apFetch(`notes/${davePublicNote.id}`)).status, 200);
		});

		test('makeNotesHiddenBefore より前のノートは 404', async () => {
			assert.strictEqual((await apFetch(`notes/${erinNote.id}`)).status, 404);
		});

		test('makeNotesFollowersOnlyBefore で followers 降格したノートは 404', async () => {
			assert.strictEqual((await apFetch(`notes/${frankNote.id}`)).status, 404);
		});

		test('localOnly ノートは 404', async () => {
			assert.strictEqual((await apFetch(`notes/${aliceLocalOnlyNote.id}`)).status, 404);
		});

		test('requireSigninToViewContents のユーザーの outbox は 404', async () => {
			assert.strictEqual((await apFetch(`users/${bob.id}/outbox?page=true`)).status, 404);
		});

		test('outbox は公開ノートを含み、localOnly ノートを含まない', async () => {
			const res = await apFetch(`users/${alice.id}/outbox?page=true`);
			assert.strictEqual(res.status, 200);
			const body = await res.json() as { orderedItems: { object?: { id?: string } | string }[] };
			const ids = body.orderedItems.map(item => typeof item.object === 'string' ? item.object : item.object?.id);
			assert.ok(ids.some(id => id?.endsWith(`/notes/${aliceNote.id}`)));
			assert.ok(ids.some(id => id?.endsWith(`/notes/${aliceSemiPublicNote.id}`)));
			assert.ok(!ids.some(id => id?.endsWith(`/notes/${aliceLocalOnlyNote.id}`)));
		});

		test('hideHomeNotes の作者の outbox DB fallback は公開ノートだけを返す', async () => {
			const res = await apFetch(`users/${dave.id}/outbox?page=true&since_id=0`);
			assert.strictEqual(res.status, 200);
			const body = await res.json() as { orderedItems: { object?: { id?: string } | string }[] };
			const ids = body.orderedItems.map(item => typeof item.object === 'string' ? item.object : item.object?.id);
			assert.ok(ids.some(id => id?.endsWith(`/notes/${davePublicNote.id}`)));
			assert.ok(!ids.some(id => id?.endsWith(`/notes/${daveHomeNote.id}`)));
		});

		test('featured は public_non_ltl のピン留めノートを含む', async () => {
			const res = await apFetch(`users/${alice.id}/collections/featured`);
			assert.strictEqual(res.status, 200);
			const body = await res.json() as { orderedItems: { id: string }[] };
			assert.ok(body.orderedItems.some(item => item.id.endsWith(`/notes/${aliceSemiPublicNote.id}`)));
		});

		test('featured のピン留め返信は hidden な返信元を埋め込まない', async () => {
			const reply = await post(alice, { text: marker('reply-to-hidden'), replyId: carolNote.id });
			await api('i/pin', { noteId: reply.id }, alice);

			const res = await apFetch(`users/${alice.id}/collections/featured`);
			assert.strictEqual(res.status, 200);
			const body = await res.json() as { orderedItems: { id: string, inReplyTo?: unknown }[] };
			const item = body.orderedItems.find(item => item.id.endsWith(`/notes/${reply.id}`));
			assert.ok(item);
			assert.strictEqual(typeof item.inReplyTo, 'string');
			assert.ok(!JSON.stringify(item).includes(carolNote.text ?? ''));
		});

		test('outbox は時限で隠れたノートを含まない', async () => {
			const res = await apFetch(`users/${erin.id}/outbox?page=true`);
			assert.strictEqual(res.status, 200);
			const body = await res.json() as { orderedItems: { object?: { id?: string } | string }[] };
			const ids = body.orderedItems.map(item => typeof item.object === 'string' ? item.object : item.object?.id);
			assert.ok(!ids.some(id => id?.endsWith(`/notes/${erinNote.id}`)));
		});

		test('ugcVisibilityForVisitor=none の間は outbox も 404', async () => {
			await api('admin/update-meta', { ugcVisibilityForVisitor: 'none' }, admin);
			try {
				assert.strictEqual((await apFetch(`users/${alice.id}/outbox?page=true`)).status, 404);
			} finally {
				await api('admin/update-meta', { ugcVisibilityForVisitor: 'all' }, admin);
			}
		});
	});

	describe('SSR/OGP (未ログインのWeb)', () => {
		test('公開ノートは本文が HTML に含まれる', async () => {
			const res = await relativeFetch(`notes/${aliceNote.id}`);
			assert.strictEqual(res.status, 200);
			const html = await res.text();
			assert.ok(html.includes(aliceNote.text ?? ''), 'note text should be in HTML');
		});

		test('public_non_ltl ノートは本文が HTML に含まれる', async () => {
			const res = await relativeFetch(`notes/${aliceSemiPublicNote.id}`);
			assert.strictEqual(res.status, 200);
			const html = await res.text();
			assert.ok(html.includes(aliceSemiPublicNote.text ?? ''), 'semi-public note text should be in HTML');
		});

		test('requireSigninToViewContents のノートは本文が HTML に含まれない', async () => {
			const res = await relativeFetch(`notes/${bobNote.id}`);
			assert.strictEqual(res.status, 200);
			const html = await res.text();
			assert.ok(!html.includes(bobNote.text ?? ''), 'note text must not leak into HTML');
		});

		test('hidePublicNotes のノートは本文が HTML に含まれない', async () => {
			const html = await (await relativeFetch(`notes/${carolNote.id}`)).text();
			assert.ok(!html.includes(carolNote.text ?? ''), 'note text must not leak into HTML');
		});

		test('時限で隠れたノートは本文が HTML に含まれない', async () => {
			const html = await (await relativeFetch(`notes/${erinNote.id}`)).text();
			assert.ok(!html.includes(erinNote.text ?? ''), 'note text must not leak into HTML');
		});

		test('localOnly ノートは本文が HTML に含まれない', async () => {
			const html = await (await relativeFetch(`notes/${aliceLocalOnlyNote.id}`)).text();
			assert.ok(!html.includes(aliceLocalOnlyNote.text ?? ''), 'note text must not leak into HTML');
		});
	});

	describe('embed', () => {
		test('公開ノートは埋め込みに含まれる', async () => {
			const res = await relativeFetch(`embed/notes/${aliceNote.id}`);
			assert.strictEqual(res.status, 200);
			const html = await res.text();
			assert.ok(html.includes(aliceNote.text ?? ''), 'note text should be in embed HTML');
		});

		test('public_non_ltl ノートは埋め込みに含まれる', async () => {
			const res = await relativeFetch(`embed/notes/${aliceSemiPublicNote.id}`);
			assert.strictEqual(res.status, 200);
			const html = await res.text();
			assert.ok(html.includes(aliceSemiPublicNote.text ?? ''), 'semi-public note text should be in embed HTML');
		});

		test('requireSigninToViewContents のノートは埋め込みに含まれない', async () => {
			const html = await (await relativeFetch(`embed/notes/${bobNote.id}`)).text();
			assert.ok(!html.includes(bobNote.text ?? ''), 'note text must not leak into embed HTML');
		});

		test('時限で隠れたノートは埋め込みに含まれない', async () => {
			const html = await (await relativeFetch(`embed/notes/${erinNote.id}`)).text();
			assert.ok(!html.includes(erinNote.text ?? ''), 'note text must not leak into embed HTML');
		});
	});

	describe('feed と notes endpoint', () => {
		test('JSON feed は public_non_ltl ノートを含む', async () => {
			const res = await relativeFetch(`@${alice.username}.json`);
			assert.strictEqual(res.status, 200);
			const feed = await res.json() as { items: { content_html?: string }[] };
			assert.ok(feed.items.some(item => item.content_html?.includes(aliceSemiPublicNote.text ?? '')));
		});

		test('notes endpoint は public_non_ltl を返し、viewer の hidePublicNotes を本人へ適用しない', async () => {
			const res = await api('notes', { limit: 100 }, carol);
			assert.strictEqual(res.status, 200);
			assert.ok(res.body.some(note => note.id === aliceSemiPublicNote.id));
			const ownNote = res.body.find(note => note.id === carolNote.id);
			assert.ok(ownNote);
			assert.notStrictEqual(ownNote.isHidden, true);
		});

		test('notes endpoint はサーバーブロック済みホストを limit 適用前に除く', async () => {
			// 直前に可視ノートを置き、ブロック済みノートを除いた後の1件が
			// 他の fixture の非公開設定に依存しないようにする
			const visibleNote = await post(alice, { text: marker('blocked-host-visible-control') });
			const blockedUser = await signup({ username: 'blocked_notes_user', host: 'blocked-notes.example' });
			const blockedNote = await post(blockedUser, { text: marker('blocked-host-note') });
			await api('admin/update-meta', { blockedHosts: ['blocked-notes.example'] }, admin);
			try {
				const res = await api('notes', { limit: 1 });
				assert.strictEqual(res.status, 200);
				assert.strictEqual(res.body.length, 1);
				assert.strictEqual(res.body[0].id, visibleNote.id);
				assert.notStrictEqual(res.body[0].id, blockedNote.id);
			} finally {
				await api('admin/update-meta', { blockedHosts: [] }, admin);
			}
		});
	});

	describe('REST API (未ログイン)', () => {
		const expectNoSuchNote = async (noteId: string) => {
			const res = await api('notes/show', { noteId });
			assert.strictEqual(res.status, 400);
			assert.strictEqual(castAsError(res.body as any).error.code, 'NO_SUCH_NOTE');
		};

		test('hidden note の direct access は NO_SUCH_NOTE になる', async () => {
			await expectNoSuchNote(bobNote.id);
			await expectNoSuchNote(carolNote.id);
			await expectNoSuchNote(erinNote.id);
		});

		test('users/notes は hidden note を返さない', async () => {
			for (const [user, hiddenNote] of [
				[bob, bobNote],
				[carol, carolNote],
				[erin, erinNote],
			] as const) {
				const res = await api('users/notes', { userId: user.id, limit: 100 });
				assert.strictEqual(res.status, 200);
				assert.ok(!res.body.some(note => note.id === hiddenNote.id));
			}

			const visible = await api('users/notes', { userId: alice.id, limit: 100 });
			assert.strictEqual(visible.status, 200);
			assert.ok(visible.body.some(note => note.id === aliceNote.id));
		});

		test('users/notes は最新側の hidden note を読み飛ばして古い公開ノートを返す', async () => {
			const scanUser = await signup({ username: `anonscan${Date.now().toString(36)}` });
			const visibleNote = await post(scanUser, { text: marker('scan-visible') });
			for (let i = 0; i < 12; i++) {
				await post(scanUser, { text: marker(`scan-hidden-${i}`), localOnly: true });
			}

			const res = await api('users/notes', { userId: scanUser.id, limit: 10 });
			assert.strictEqual(res.status, 200);
			assert.ok(res.body.some(note => note.id === visibleNote.id));
			assert.ok(!res.body.some(note => note.localOnly));
		});

		test('replies/quotes/renotes/children は最新側の hidden note を読み飛ばす', async () => {
			const root = await post(alice, { text: marker('scan-root') });
			const visibleReply = await post(alice, { text: marker('scan-visible-reply'), replyId: root.id });
			const visibleQuote = await post(alice, { text: marker('scan-visible-quote'), renoteId: root.id });
			const visibleRenote = await post(alice, { renoteId: root.id });

			for (let i = 0; i < 3; i++) {
				await post(bob, { text: marker(`scan-hidden-reply-${i}`), replyId: root.id });
				await post(bob, { text: marker(`scan-hidden-quote-${i}`), renoteId: root.id });
				await post(bob, { renoteId: root.id });
			}

			const replies = await api('notes/replies', { noteId: root.id, limit: 1 });
			assert.strictEqual(replies.status, 200);
			assert.deepStrictEqual(replies.body.map(note => note.id), [visibleReply.id]);

			const quotes = await api('notes/quotes', { noteId: root.id, limit: 1 });
			assert.strictEqual(quotes.status, 200);
			assert.deepStrictEqual(quotes.body.map(note => note.id), [visibleQuote.id]);

			const renotes = await api('notes/renotes', { noteId: root.id, limit: 1 });
			assert.strictEqual(renotes.status, 200);
			assert.deepStrictEqual(renotes.body.map(note => note.id), [visibleRenote.id]);

			const children = await api('notes/children', { noteId: root.id, limit: 2 });
			assert.strictEqual(children.status, 200);
			assert.deepStrictEqual(children.body.map(note => note.id).sort(), [visibleReply.id, visibleQuote.id].sort());
		});

		test('clips/notes と search-by-tag は最新側の hidden note を読み飛ばす', async () => {
			const clip = await api('clips/create', { name: marker('scan-clip'), isPublic: true }, alice);
			assert.strictEqual(clip.status, 200);
			const visibleClipNote = await post(alice, { text: marker('scan-visible-clip-note') });
			await api('clips/add-note', { clipId: clip.body.id, noteId: visibleClipNote.id }, alice);
			for (let i = 0; i < 3; i++) {
				const hiddenClipNote = await post(bob, { text: marker(`scan-hidden-clip-note-${i}`) });
				await api('clips/add-note', { clipId: clip.body.id, noteId: hiddenClipNote.id }, alice);
			}

			const clipNotes = await api('clips/notes', { clipId: clip.body.id, limit: 1 });
			assert.strictEqual(clipNotes.status, 200);
			assert.deepStrictEqual(clipNotes.body.map(note => note.id), [visibleClipNote.id]);

			const tag = `scantag${Date.now().toString(36)}`;
			const visibleTaggedNote = await post(alice, { text: `${marker('scan-visible-tag')} #${tag}` });
			for (let i = 0; i < 3; i++) {
				await post(bob, { text: `${marker(`scan-hidden-tag-${i}`)} #${tag}` });
			}

			const taggedNotes = await api('notes/search-by-tag', { tag, limit: 1 });
			assert.strictEqual(taggedNotes.status, 200);
			assert.deepStrictEqual(taggedNotes.body.map(note => note.id), [visibleTaggedNote.id]);
		});

		test('users/show は hidden note のピン留め ID を返さない', async () => {
			await api('i/pin', { noteId: carolNote.id }, carol);
			const res = await api('users/show', { userId: carol.id });
			assert.strictEqual(res.status, 200);
			assert.ok(!res.body.pinnedNoteIds.includes(carolNote.id));
			assert.ok(!res.body.pinnedNotes.some(note => note.id === carolNote.id));
		});

		test('ログイン済みの作者自身は users/notes で hidden note を取得できる', async () => {
			const res = await api('users/notes', { userId: bob.id, limit: 100 }, bob);
			assert.strictEqual(res.status, 200);
			assert.ok(res.body.some(note => note.id === bobNote.id));
		});
	});

	// 署名済みリモートからの取得の分類 (実サーバー・実署名の統合テスト)
	describe('signed remote fetch classification', () => {
		const REMOTE_HOST = 'signed.example.com';
		const REMOTE_KEY_ID = `https://${REMOTE_HOST}/users/remote#main-key`;
		const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
		const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

		let bobRestrictedNote: misskey.entities.Note;

		beforeAll(async () => {
			bobRestrictedNote = await post(bob, { text: marker('bob-signed') });

			// 稼働中サーバーのDBにリモートの署名者 (ユーザー+公開鍵) を直接登録する
			const db = await initTestDb(true);
			const remoteUserId = 'signedremoteuser0001';
			await db.getRepository(MiUser).insert({
				id: remoteUserId,
				username: 'remote',
				usernameLower: 'remote',
				host: REMOTE_HOST,
				uri: `https://${REMOTE_HOST}/users/remote`,
				inbox: `https://${REMOTE_HOST}/users/remote/inbox`,
				sharedInbox: `https://${REMOTE_HOST}/inbox`,
			});
			await db.getRepository(MiUserPublickey).insert({
				userId: remoteUserId,
				keyId: REMOTE_KEY_ID,
				keyPem: publicKeyPem,
			});
			await db.destroy();
		}, 1000 * 60 * 2);

		// 署名検証は Host ヘッダーが config.host (ポートなし) と一致するものだけを自分宛てとして
		// 受け付ける。テストサーバーは 127.0.0.1:port で待ち受けているため、node:http で
		// Host ヘッダーを config.host に固定してリクエストし、そのホスト名で署名する。
		const signedApFetch = async (path: string, opts: { keyId?: string; signWith?: typeof privateKey; hostOverride?: string } = {}): Promise<{ status: number; body?: unknown }> => {
			const date = new Date().toUTCString();
			const hostname = opts.hostOverride ?? new URL(origin).hostname;
			const signingString = [
				`(request-target): get /${path}`,
				`host: ${hostname}`,
				`date: ${date}`,
			].join('\n');
			const signature = createSign('sha256').update(signingString).sign(opts.signWith ?? privateKey, 'base64');
			return await new Promise((resolve, reject) => {
				const req = httpRequest({
					hostname: '127.0.0.1',
					port,
					path: `/${path}`,
					method: 'GET',
					headers: {
						'Host': hostname,
						'Accept': AP,
						'Date': date,
						'Signature': `keyId="${opts.keyId ?? REMOTE_KEY_ID}",algorithm="rsa-sha256",headers="(request-target) host date",signature="${signature}"`,
					},
				}, (res) => {
					const chunks: Buffer[] = [];
					res.on('data', chunk => chunks.push(chunk));
					res.on('end', () => {
						const text = Buffer.concat(chunks).toString('utf8');
						let body: unknown;
						try {
							body = JSON.parse(text);
						} catch {
							body = undefined;
						}
						resolve({ status: res.statusCode ?? 0, body });
					});
				});
				req.on('error', reject);
				req.end();
			});
		};

		test('検証できた署名なら requireSigninToViewContents のノートも返る (署名済みリモートは制限の対象外)', async () => {
			const res = await signedApFetch(`notes/${bobRestrictedNote.id}`);
			assert.strictEqual(res.status, 200);
		});

		test('検証できた署名なら requireSigninToViewContents のユーザーの outbox も返る', async () => {
			const res = await signedApFetch(`users/${bob.id}/outbox?page=true`);
			assert.strictEqual(res.status, 200);
			const body = res.body as { orderedItems: { object?: { id?: string } | string }[] };
			const ids = body.orderedItems.map(item => typeof item.object === 'string' ? item.object : item.object?.id);
			assert.ok(ids.some(id => id?.endsWith(`/notes/${bobRestrictedNote.id}`)));
		});

		test('検証できた署名なら outbox のDB fallbackでも制限付きノートを返す', async () => {
			const res = await signedApFetch(`users/${bob.id}/outbox?page=true&since_id=0`);
			assert.strictEqual(res.status, 200);
			const body = res.body as { orderedItems: { object?: { id?: string } | string }[] };
			const ids = body.orderedItems.map(item => typeof item.object === 'string' ? item.object : item.object?.id);
			assert.ok(ids.some(id => id?.endsWith(`/notes/${bobRestrictedNote.id}`)));
		});

		test('不正な署名は匿名として扱われ 404', async () => {
			const { privateKey: otherKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
			const res = await signedApFetch(`notes/${bobRestrictedNote.id}`, { signWith: otherKey });
			assert.strictEqual(res.status, 404);
		});

		test('未登録ホストの未知の署名者は匿名として扱われ 404 (公開ノートは返る)', async () => {
			const resHidden = await signedApFetch(`notes/${bobRestrictedNote.id}`, { keyId: 'https://unregistered.example/users/x#main-key' });
			assert.strictEqual(resHidden.status, 404);
			const resPublic = await signedApFetch(`notes/${aliceNote.id}`, { keyId: 'https://unregistered.example/users/x#main-key' });
			assert.strictEqual(resPublic.status, 200);
		});

		test('Host ヘッダーにポートが付くリクエストは自ホスト宛てとみなさず匿名として扱う', async () => {
			const hostWithPort = `${new URL(origin).hostname}:${port}`;
			const resHidden = await signedApFetch(`notes/${bobRestrictedNote.id}`, { hostOverride: hostWithPort });
			assert.strictEqual(resHidden.status, 404);
			const resPublic = await signedApFetch(`notes/${aliceNote.id}`, { hostOverride: hostWithPort });
			assert.strictEqual(resPublic.status, 200);
		});
	});

	describe('設定の往復 (admin/update-meta → admin/meta)', () => {
		test('allowUnregisteredApSignerVerification は保存・読み出し・復元できる (既定は無効)', async () => {
			const before = await api('admin/meta', {}, admin);
			assert.strictEqual(before.body.allowUnregisteredApSignerVerification, false);

			await api('admin/update-meta', { allowUnregisteredApSignerVerification: true }, admin);
			const after = await api('admin/meta', {}, admin);
			assert.strictEqual(after.body.allowUnregisteredApSignerVerification, true);

			// 有効にしても既存の分類は変わらない: 登録済みホストの検証済み署名は引き続き対象外
			// (未登録ホストへの実際の取得を伴う経路はユニットテストでモック検証済み)

			await api('admin/update-meta', { allowUnregisteredApSignerVerification: false }, admin);
			const restored = await api('admin/meta', {}, admin);
			assert.strictEqual(restored.body.allowUnregisteredApSignerVerification, false);
		});
	});
});
