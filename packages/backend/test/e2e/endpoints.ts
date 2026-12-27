/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { randomUUID } from 'node:crypto';
import { describe, beforeAll, afterAll, test, expect, vi } from 'vitest';
// node-fetch only supports it's own Blob yet
// https://github.com/node-fetch/node-fetch/pull/1664
import { Blob, FormData } from 'node-fetch';
import { api, castAsError, createAppToken, initTestDb, post, relativeFetch, role, signup, simpleGet, uploadFile } from '../utils.js';
import type * as misskey from 'misskey-js';
import { MiPasswordResetRequest, MiSignin, MiUser } from '@/models/_.js';
import { genAidx } from '@/misc/id/aidx.js';

const waitForPushToTlOptions = { timeout: 3000, interval: 25 };

describe('Endpoints', () => {
	let alice: misskey.entities.SignupResponse;
	let bob: misskey.entities.SignupResponse;
	let carol: misskey.entities.SignupResponse;
	let dave: misskey.entities.SignupResponse;

	beforeAll(async () => {
		alice = await signup({ username: 'alice' });
		bob = await signup({ username: 'bob' });
		carol = await signup({ username: 'carol' });
		dave = await signup({ username: 'dave' });
		await api('admin/update-meta', { federation: 'all' }, alice as misskey.entities.SignupResponse);
	}, 1000 * 60 * 2);

	describe('signup', () => {
		test('不正なユーザー名でアカウントが作成できない', async () => {
			const res = await api('signup', {
				username: 'test.',
				password: 'test',
			});
			assert.strictEqual(res.status, 400);
		});

		test('空のパスワードでアカウントが作成できない', async () => {
			const res = await api('signup', {
				username: 'test',
				password: '',
			});
			assert.strictEqual(res.status, 400);
		});

		test('正しくアカウントが作成できる', async () => {
			const me = {
				username: 'test1',
				password: 'test1',
			};

			const res = await api('signup', me);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && !Array.isArray(res.body), true);
			assert.strictEqual(res.body.username, me.username);
		});

		test('同じユーザー名のアカウントは作成できない', async () => {
			const res = await api('signup', {
				username: 'test1',
				password: 'test1',
			});

			assert.strictEqual(res.status, 400);
		});
	});

	describe('signup-pending', () => {
		beforeAll(async () => {
			await api('admin/update-meta', {
				emailRequiredForSignup: true,
				enableActiveEmailValidation: false,
			}, alice);
		});

		afterAll(async () => {
			await api('admin/update-meta', {
				emailRequiredForSignup: false,
				enableActiveEmailValidation: true,
			}, alice);
		});

		test('codeが文字列でない本文では他人の仮登録からアカウントが作成されない', async () => {
			const pending = await api('signup', {
				username: 'signuppendingvictim',
				password: 'test',
				emailAddress: 'signuppendingvictim@example.com',
			});
			assert.strictEqual(pending.status, 204);

			const resEmpty = await relativeFetch('api/signup-pending', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({}),
			});
			assert.strictEqual(resEmpty.status, 400);

			const resNull = await relativeFetch('api/signup-pending', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ code: null }),
			});
			assert.strictEqual(resNull.status, 400);
		});
	});

	describe('signin-flow', () => {
		test('間違ったパスワードでサインインできない', async () => {
			const res = await api('signin-flow', {
				username: 'test1',
				password: 'bar',
			});

			assert.strictEqual(res.status, 403);
		});

		test('クエリをインジェクションできない', async () => {
			const res = await api('signin-flow', {
				username: 'test1',
				// @ts-expect-error password must be string
				password: {
					$gt: '',
				},
			});

			assert.strictEqual(res.status, 400);
		});

		test('正しい情報でサインインできる', async () => {
			const res = await api('signin-flow', {
				username: 'test1',
				password: 'test1',
			});

			assert.strictEqual(res.status, 200);
		});

		test('削除処理中のユーザーはサインインできない', async () => {
			const user = await signup({ username: 'deletedsignin', password: 'deletedsignin' });
			await api('i/delete-account', { password: 'deletedsignin' }, user);

			const res = await api('signin-flow', {
				username: 'deletedsignin',
				password: 'deletedsignin',
			});

			assert.strictEqual(res.status, 404);
		});
	});

	describe('i/update', () => {
		test('アカウント設定を更新できる', async () => {
			const myName = '大室櫻子';
			const myLocation = '七森中';
			const myBirthday = '2000-09-07';

			const res = await api('i/update', {
				name: myName,
				location: myLocation,
				birthday: myBirthday,
			}, alice);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && !Array.isArray(res.body), true);
			assert.strictEqual(res.body.name, myName);
			assert.strictEqual(res.body.location, myLocation);
			assert.strictEqual(res.body.birthday, myBirthday);
		});

		test('名前を空白のみにした場合nullになる', async () => {
			const res = await api('i/update', {
				name: ' ',
			}, alice);
			assert.strictEqual(res.status, 200);
			assert.strictEqual(res.body.name, null);
		});

		test('名前の前後に空白（ホワイトスペース）を入れてもトリムされる', async () => {
			const res = await api('i/update', {
				// https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Lexical_grammar#white_space
				name: ' あ い う \u0009\u000b\u000c\u0020\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u202f\u205f\u3000\ufeff',
			}, alice);
			assert.strictEqual(res.status, 200);
			assert.strictEqual(res.body.name, 'あ い う');
		});

		test('誕生日の設定を削除できる', async () => {
			await api('i/update', {
				birthday: '2000-09-07',
			}, alice);

			const res = await api('i/update', {
				birthday: null,
			}, alice);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && !Array.isArray(res.body), true);
			assert.strictEqual(res.body.birthday, null);
		});

		test('不正な誕生日の形式で怒られる', async () => {
			const res = await api('i/update', {
				birthday: '2000/09/07',
			}, alice);
			assert.strictEqual(res.status, 400);
		});
	});

	describe('users/show', () => {
		test('ユーザーが取得できる', async () => {
			const res = await api('users/show', {
				userId: alice.id,
			}, alice);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && !Array.isArray(res.body), true);
			assert.strictEqual((res.body as unknown as { id: string }).id, alice.id);
		});

		test('ユーザーが存在しなかったら怒る', async () => {
			const res = await api('users/show', {
				userId: '000000000000000000000000',
			});
			assert.strictEqual(res.status, 404);
		});

		test('間違ったIDで怒られる', async () => {
			const res = await api('users/show', {
				userId: 'kyoppie',
			});
			assert.strictEqual(res.status, 404);
		});
	});

	describe('notes/show', () => {
		test('投稿が取得できる', async () => {
			const myPost = await post(alice, {
				text: 'test',
			});

			const res = await api('notes/show', {
				noteId: myPost.id,
			}, alice);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && !Array.isArray(res.body), true);
			assert.strictEqual(res.body.id, myPost.id);
			assert.strictEqual(res.body.text, myPost.text);
		});

		test('投稿が存在しなかったら怒る', async () => {
			const res = await api('notes/show', {
				noteId: '000000000000000000000000',
			});
			assert.strictEqual(res.status, 400);
		});

		test('間違ったIDで怒られる', async () => {
			const res = await api('notes/show', {
				noteId: 'kyoppie',
			});
			assert.strictEqual(res.status, 400);
		});
	});

	describe('notes/reactions/create', () => {
		test('リアクションできる', async () => {
			const bobPost = await post(bob, { text: 'hi' });

			const res = await api('notes/reactions/create', {
				noteId: bobPost.id,
				reaction: '🚀',
			}, alice);

			assert.strictEqual(res.status, 204);

			const resNote = await api('notes/show', {
				noteId: bobPost.id,
			}, alice);

			assert.strictEqual(resNote.status, 200);
			assert.strictEqual(resNote.body.reactions['🚀'], 1);
		});

		test('自分の投稿にもリアクションできる', async () => {
			const myPost = await post(alice, { text: 'hi' });

			const res = await api('notes/reactions/create', {
				noteId: myPost.id,
				reaction: '🚀',
			}, alice);

			assert.strictEqual(res.status, 204);
		});

		test('種類の異なるリアクションは併存する', async () => {
			const bobPost = await post(bob, { text: 'hi' });

			await api('notes/reactions/create', {
				noteId: bobPost.id,
				reaction: '🥰',
			}, alice);

			const res = await api('notes/reactions/create', {
				noteId: bobPost.id,
				reaction: '🚀',
			}, alice);

			assert.strictEqual(res.status, 204);

			const resNote = await api('notes/show', {
				noteId: bobPost.id,
			}, alice);

			assert.strictEqual(resNote.status, 200);
			assert.deepStrictEqual(resNote.body.reactions, { '🚀': 1, '🥰': 1 });
		});

		test('存在しない投稿にはリアクションできない', async () => {
			const res = await api('notes/reactions/create', {
				noteId: '000000000000000000000000',
				reaction: '🚀',
			}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('リノートにリアクションできない', async () => {
			const bobNote = await post(bob, { text: 'hi' });
			const bobRenote = await post(bob, { renoteId: bobNote.id });

			const res = await api('notes/reactions/create', {
				noteId: bobRenote.id,
				reaction: '🚀',
			}, alice);

			assert.strictEqual(res.status, 400);
			assert.ok(res.body);
			assert.strictEqual(castAsError(res.body).error.code, 'CANNOT_REACT_TO_RENOTE');
		});

		test('引用にリアクションできる', async () => {
			const bobNote = await post(bob, { text: 'hi' });
			const bobRenote = await post(bob, { text: 'hi again', renoteId: bobNote.id });

			const res = await api('notes/reactions/create', {
				noteId: bobRenote.id,
				reaction: '🚀',
			}, alice);

			assert.strictEqual(res.status, 204);
		});

		test('空文字列のリアクションは\u2764にフォールバックされる', async () => {
			const bobNote = await post(bob, { text: 'hi' });

			const res = await api('notes/reactions/create', {
				noteId: bobNote.id,
				reaction: '',
			}, alice);

			assert.strictEqual(res.status, 204);

			// forkでは notes/reactions は未認証に空配列を返すので、認証済みで確認する
			const reaction = await api('notes/reactions', {
				noteId: bobNote.id,
			}, alice);

			assert.strictEqual(reaction.body.length, 1);
			assert.strictEqual(reaction.body[0].type, '\u2764');
		});

		test('絵文字ではない文字列のリアクションは\u2764にフォールバックされる', async () => {
			const bobNote = await post(bob, { text: 'hi' });

			const res = await api('notes/reactions/create', {
				noteId: bobNote.id,
				reaction: 'Hello!',
			}, alice);

			assert.strictEqual(res.status, 204);

			// forkでは notes/reactions は未認証に空配列を返すので、認証済みで確認する
			const reaction = await api('notes/reactions', {
				noteId: bobNote.id,
			}, alice);

			assert.strictEqual(reaction.body.length, 1);
			assert.strictEqual(reaction.body[0].type, '\u2764');
		});

		test('空のパラメータで怒られる', async () => {
			// @ts-expect-error param must not be empty
			const res = await api('notes/reactions/create', {}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('間違ったIDで怒られる', async () => {
			const res = await api('notes/reactions/create', {
				noteId: 'kyoppie',
				reaction: '🚀',
			}, alice);

			assert.strictEqual(res.status, 400);
		});
	});

	describe('following/create', () => {
		test('フォローできる', async () => {
			const res = await api('following/create', {
				userId: alice.id,
			}, bob);

			assert.strictEqual(res.status, 200);

			const connection = await initTestDb(true);
			const Users = connection.getRepository(MiUser);
			const newBob = await Users.findOneByOrFail({ id: bob.id });
			assert.strictEqual(newBob.followersCount, 0);
			assert.strictEqual(newBob.followingCount, 1);
			const newAlice = await Users.findOneByOrFail({ id: alice.id });
			assert.strictEqual(newAlice.followersCount, 1);
			assert.strictEqual(newAlice.followingCount, 0);
			connection.destroy();
		});

		test('既にフォローしている場合は怒る', async () => {
			const res = await api('following/create', {
				userId: alice.id,
			}, bob);

			assert.strictEqual(res.status, 400);
		});

		test('存在しないユーザーはフォローできない', async () => {
			const res = await api('following/create', {
				userId: '000000000000000000000000',
			}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('自分自身はフォローできない', async () => {
			const res = await api('following/create', {
				userId: alice.id,
			}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('空のパラメータで怒られる', async () => {
			// @ts-expect-error params must not be empty
			const res = await api('following/create', {}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('間違ったIDで怒られる', async () => {
			const res = await api('following/create', {
				userId: 'foo',
			}, alice);

			assert.strictEqual(res.status, 400);
		});
	});

	describe('following/delete', () => {
		test('フォロー解除できる', async () => {
			await api('following/create', {
				userId: alice.id,
			}, bob);

			const res = await api('following/delete', {
				userId: alice.id,
			}, bob);

			assert.strictEqual(res.status, 200);

			const connection = await initTestDb(true);
			const Users = connection.getRepository(MiUser);
			const newBob = await Users.findOneByOrFail({ id: bob.id });
			assert.strictEqual(newBob.followersCount, 0);
			assert.strictEqual(newBob.followingCount, 0);
			const newAlice = await Users.findOneByOrFail({ id: alice.id });
			assert.strictEqual(newAlice.followersCount, 0);
			assert.strictEqual(newAlice.followingCount, 0);
			connection.destroy();
		});

		test('フォローしていない場合は怒る', async () => {
			const res = await api('following/delete', {
				userId: alice.id,
			}, bob);

			assert.strictEqual(res.status, 400);
		});

		test('存在しないユーザーはフォロー解除できない', async () => {
			const res = await api('following/delete', {
				userId: '000000000000000000000000',
			}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('自分自身はフォロー解除できない', async () => {
			const res = await api('following/delete', {
				userId: alice.id,
			}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('空のパラメータで怒られる', async () => {
			// @ts-expect-error params must not be empty
			const res = await api('following/delete', {}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('間違ったIDで怒られる', async () => {
			const res = await api('following/delete', {
				userId: 'kyoppie',
			}, alice);

			assert.strictEqual(res.status, 400);
		});
	});

	describe('channels/search', () => {
		test('空白検索で一覧を取得できる', async () => {
			await api('channels/create', {
				name: 'aaa',
				description: 'bbb',
			}, bob);
			await api('channels/create', {
				name: 'ccc1',
				description: 'ddd1',
			}, bob);
			await api('channels/create', {
				name: 'ccc2',
				description: 'ddd2',
			}, bob);

			const res = await api('channels/search', {
				query: '',
			}, bob);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && Array.isArray(res.body), true);
			assert.strictEqual(res.body.length, 3);
		});
		test('名前のみの検索で名前を検索できる', async () => {
			const res = await api('channels/search', {
				query: 'aaa',
				type: 'nameOnly',
			}, bob);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && Array.isArray(res.body), true);
			assert.strictEqual(res.body.length, 1);
			assert.strictEqual(res.body[0].name, 'aaa');
		});
		test('名前のみの検索で名前を複数検索できる', async () => {
			const res = await api('channels/search', {
				query: 'ccc',
				type: 'nameOnly',
			}, bob);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && Array.isArray(res.body), true);
			assert.strictEqual(res.body.length, 2);
		});
		test('名前のみの検索で説明は検索できない', async () => {
			const res = await api('channels/search', {
				query: 'bbb',
				type: 'nameOnly',
			}, bob);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && Array.isArray(res.body), true);
			assert.strictEqual(res.body.length, 0);
		});
		test('名前と説明の検索で名前を検索できる', async () => {
			const res = await api('channels/search', {
				query: 'ccc1',
			}, bob);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && Array.isArray(res.body), true);
			assert.strictEqual(res.body.length, 1);
			assert.strictEqual(res.body[0].name, 'ccc1');
		});
		test('名前と説明での検索で説明を検索できる', async () => {
			const res = await api('channels/search', {
				query: 'ddd1',
			}, bob);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && Array.isArray(res.body), true);
			assert.strictEqual(res.body.length, 1);
			assert.strictEqual(res.body[0].name, 'ccc1');
		});
		test('名前と説明の検索で名前を複数検索できる', async () => {
			const res = await api('channels/search', {
				query: 'ccc',
			}, bob);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && Array.isArray(res.body), true);
			assert.strictEqual(res.body.length, 2);
		});
		test('名前と説明での検索で説明を複数検索できる', async () => {
			const res = await api('channels/search', {
				query: 'ddd',
			}, bob);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && Array.isArray(res.body), true);
			assert.strictEqual(res.body.length, 2);
		});
	});

	describe('drive', () => {
		test('ドライブ情報を取得できる', async () => {
			const res = await api('drive', {}, alice);
			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && !Array.isArray(res.body), true);
			expect(res.body).toHaveProperty('usage', 0);
		});
	});

	describe('drive/files/create', () => {
		const assignRole = async (userId: string, policies: Record<string, unknown>) => {
			const createdRole = await role(alice, {}, policies);

			const assign = await api('admin/roles/assign', {
				userId,
				roleId: createdRole.id,
			}, alice);

			assert.strictEqual(assign.status, 204);

			return createdRole;
		};

		const cleanupRole = async (userId: string, roleId: string) => {
			await api('admin/roles/unassign', {
				userId,
				roleId,
			}, alice);

			await api('admin/roles/delete', {
				roleId,
			}, alice);
		};

		test('ファイルを作成できる', async () => {
			const res = await uploadFile(alice);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && !Array.isArray(res.body), true);
			assert.strictEqual(res.body!.name, '192.jpg');
		});

		test('ファイルの後にだけ認証トークンがある場合は拒否する', async () => {
			const body = new FormData();
			body.append('file', new Blob(['test']), 'test.txt');
			body.append('i', alice.token);

			const res = await relativeFetch('api/drive/files/create', { method: 'POST', body });

			assert.strictEqual(res.status, 401);
			assert.strictEqual(castAsError(await res.json() as Record<string, unknown>).error.code, 'CREDENTIAL_REQUIRED');
		});

		test('ファイルに名前を付けられる', async () => {
			const res = await uploadFile(alice, { name: 'Belmond.jpg' });

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && !Array.isArray(res.body), true);
			assert.strictEqual(res.body!.name, 'Belmond.jpg');
		});

		test('ファイルに名前を付けられるが、拡張子は正しいものになる', async () => {
			const res = await uploadFile(alice, { name: 'Belmond.png' });

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && !Array.isArray(res.body), true);
			assert.strictEqual(res.body!.name, 'Belmond.png.jpg');
		});

		test('ファイル無しで怒られる', async () => {
			// @ts-expect-error params must not be empty
			const res = await api('drive/files/create', {}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('SVGファイルを作成できる', async () => {
			const res = await uploadFile(alice, { path: 'image.svg' });

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && !Array.isArray(res.body), true);
			assert.strictEqual(res.body!.name, 'image.svg');
			assert.strictEqual(res.body!.type, 'image/svg+xml');
		});

		for (const type of ['webp', 'avif']) {
			const mediaType = `image/${type}`;

			const getWebpublicType = async (user: misskey.entities.SignupResponse, fileId: string): Promise<string> => {
				// drive/files/create does not expose webpublicType directly, so get it by posting it
				const res = await post(user, {
					text: mediaType,
					fileIds: [fileId],
				});
				const apRes = await simpleGet(`notes/${res.id}`, 'application/activity+json');
				assert.strictEqual(apRes.status, 200);
				assert.ok(Array.isArray(apRes.body.attachment));
				return apRes.body.attachment[0].mediaType;
			};

			test(`透明な${type}ファイルを作成できる`, async () => {
				const path = `with-alpha.${type}`;
				const res = await uploadFile(alice, { path });

				assert.strictEqual(res.status, 200);
				assert.strictEqual(res.body!.name, path);
				assert.strictEqual(res.body!.type, mediaType);

				const webpublicType = await getWebpublicType(alice, res.body!.id);
				assert.strictEqual(webpublicType, 'image/webp');
			});

			test(`透明じゃない${type}ファイルを作成できる`, async () => {
				const path = `without-alpha.${type}`;
				const res = await uploadFile(alice, { path });
				assert.strictEqual(res.status, 200);
				assert.strictEqual(res.body!.name, path);
				assert.strictEqual(res.body!.type, mediaType);

				const webpublicType = await getWebpublicType(alice, res.body!.id);
				assert.strictEqual(webpublicType, 'image/webp');
			});
		}

		test('uploadableFileTypes が */* なら任意のファイルをアップロードできる', async () => {
			const createdRole = await assignRole(bob.id, {
				uploadableFileTypes: {
					useDefault: false,
					priority: 1,
					value: ['*/*'],
				},
			});

			try {
				const res = await uploadFile(bob, {
					blob: new Blob([new Uint8Array(10)]),
				});

				assert.strictEqual(res.status, 200);
			} finally {
				await cleanupRole(bob.id, createdRole.id);
			}
		});

		test('uploadableFileTypes に含まれない MIME type は拒否される', async () => {
			const createdRole = await assignRole(bob.id, {
				uploadableFileTypes: {
					useDefault: false,
					priority: 1,
					value: ['image/png'],
				},
			});

			try {
				const res = await uploadFile(bob, { path: '192.jpg' });

				assert.strictEqual(res.status, 400);
				assert.ok(res.body);
				assert.strictEqual(castAsError(res.body).error.code, 'UNALLOWED_FILE_TYPE');
			} finally {
				await cleanupRole(bob.id, createdRole.id);
			}
		});

		test('maxFileSizeMb 制限付きロールでも制限内ならアップロードできる', async () => {
			const allowAllTypesRole = await assignRole(bob.id, {
				uploadableFileTypes: {
					useDefault: false,
					priority: 1,
					value: ['*/*'],
				},
			});
			const tinyAttachmentRole = await assignRole(bob.id, {
				maxFileSizeMb: {
					useDefault: false,
					priority: 1,
					value: 10 / 1024 / 1024, // 10バイト
				},
			});

			try {
				const res = await uploadFile(bob, {
					blob: new Blob([new Uint8Array(10)]),
				});

				assert.strictEqual(res.status, 200);
			} finally {
				await cleanupRole(bob.id, tinyAttachmentRole.id);
				await cleanupRole(bob.id, allowAllTypesRole.id);
			}
		});

		test('maxFileSizeMb 制限を超えると 413 になる', async () => {
			const allowAllTypesRole = await assignRole(bob.id, {
				uploadableFileTypes: {
					useDefault: false,
					priority: 1,
					value: ['*/*'],
				},
			});
			const tinyAttachmentRole = await assignRole(bob.id, {
				maxFileSizeMb: {
					useDefault: false,
					priority: 1,
					value: 10 / 1024 / 1024, // 10バイト
				},
			});

			try {
				const res = await uploadFile(bob, {
					blob: new Blob([new Uint8Array(11)]),
				});

				assert.strictEqual(res.status, 413);
				assert.ok(res.body);
				assert.strictEqual(castAsError(res.body).error.code, 'MAX_FILE_SIZE_EXCEEDED');
			} finally {
				await cleanupRole(bob.id, tinyAttachmentRole.id);
				await cleanupRole(bob.id, allowAllTypesRole.id);
			}
		});
	});

	describe('drive/files/update', () => {
		test('名前を更新できる', async () => {
			const file = (await uploadFile(alice)).body;
			const newName = 'いちごパスタ.png';

			const res = await api('drive/files/update', {
				fileId: file!.id,
				name: newName,
			}, alice);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && !Array.isArray(res.body), true);
			assert.strictEqual(res.body.name, newName);
		});

		test('他人のファイルは更新できない', async () => {
			const file = (await uploadFile(alice)).body;

			const res = await api('drive/files/update', {
				fileId: file!.id,
				name: 'いちごパスタ.png',
			}, bob);

			assert.strictEqual(res.status, 400);
		});

		test('親フォルダを更新できる', async () => {
			const file = (await uploadFile(alice)).body;
			const folder = (await api('drive/folders/create', {
				name: 'test',
			}, alice)).body;

			const res = await api('drive/files/update', {
				fileId: file!.id,
				folderId: folder.id,
			}, alice);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && !Array.isArray(res.body), true);
			assert.strictEqual(res.body.folderId, folder.id);
		});

		test('親フォルダを無しにできる', async () => {
			const file = (await uploadFile(alice)).body;

			const folder = (await api('drive/folders/create', {
				name: 'test',
			}, alice)).body;

			await api('drive/files/update', {
				fileId: file!.id,
				folderId: folder.id,
			}, alice);

			const res = await api('drive/files/update', {
				fileId: file!.id,
				folderId: null,
			}, alice);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && !Array.isArray(res.body), true);
			assert.strictEqual(res.body.folderId, null);
		});

		test('他人のフォルダには入れられない', async () => {
			const file = (await uploadFile(alice)).body;
			const folder = (await api('drive/folders/create', {
				name: 'test',
			}, bob)).body;

			const res = await api('drive/files/update', {
				fileId: file!.id,
				folderId: folder.id,
			}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('存在しないフォルダで怒られる', async () => {
			const file = (await uploadFile(alice)).body;

			const res = await api('drive/files/update', {
				fileId: file!.id,
				folderId: '000000000000000000000000',
			}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('不正なフォルダIDで怒られる', async () => {
			const file = (await uploadFile(alice)).body;

			const res = await api('drive/files/update', {
				fileId: file!.id,
				folderId: 'foo',
			}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('ファイルが存在しなかったら怒る', async () => {
			const res = await api('drive/files/update', {
				fileId: '000000000000000000000000',
				name: 'いちごパスタ.png',
			}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('不正なファイル名で怒られる', async () => {
			const file = (await uploadFile(alice)).body;
			const newName = '';

			const res = await api('drive/files/update', {
				fileId: file!.id,
				name: newName,
			}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('間違ったIDで怒られる', async () => {
			const res = await api('drive/files/update', {
				fileId: 'kyoppie',
				name: 'いちごパスタ.png',
			}, alice);

			assert.strictEqual(res.status, 400);
		});
	});

	describe('drive/folders/create', () => {
		test('フォルダを作成できる', async () => {
			const res = await api('drive/folders/create', {
				name: 'test',
			}, alice);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && !Array.isArray(res.body), true);
			assert.strictEqual(res.body.name, 'test');
		});
	});

	describe('drive/folders/update', () => {
		test('名前を更新できる', async () => {
			const folder = (await api('drive/folders/create', {
				name: 'test',
			}, alice)).body;

			const res = await api('drive/folders/update', {
				folderId: folder.id,
				name: 'new name',
			}, alice);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && !Array.isArray(res.body), true);
			assert.strictEqual(res.body.name, 'new name');
		});

		test('他人のフォルダを更新できない', async () => {
			const folder = (await api('drive/folders/create', {
				name: 'test',
			}, bob)).body;

			const res = await api('drive/folders/update', {
				folderId: folder.id,
				name: 'new name',
			}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('親フォルダを更新できる', async () => {
			const folder = (await api('drive/folders/create', {
				name: 'test',
			}, alice)).body;
			const parentFolder = (await api('drive/folders/create', {
				name: 'parent',
			}, alice)).body;

			const res = await api('drive/folders/update', {
				folderId: folder.id,
				parentId: parentFolder.id,
			}, alice);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && !Array.isArray(res.body), true);
			assert.strictEqual(res.body.parentId, parentFolder.id);
		});

		test('親フォルダを無しに更新できる', async () => {
			const folder = (await api('drive/folders/create', {
				name: 'test',
			}, alice)).body;
			const parentFolder = (await api('drive/folders/create', {
				name: 'parent',
			}, alice)).body;
			await api('drive/folders/update', {
				folderId: folder.id,
				parentId: parentFolder.id,
			}, alice);

			const res = await api('drive/folders/update', {
				folderId: folder.id,
				parentId: null,
			}, alice);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof res.body === 'object' && !Array.isArray(res.body), true);
			assert.strictEqual(res.body.parentId, null);
		});

		test('他人のフォルダを親フォルダに設定できない', async () => {
			const folder = (await api('drive/folders/create', {
				name: 'test',
			}, alice)).body;
			const parentFolder = (await api('drive/folders/create', {
				name: 'parent',
			}, bob)).body;

			const res = await api('drive/folders/update', {
				folderId: folder.id,
				parentId: parentFolder.id,
			}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('フォルダが循環するような構造にできない', async () => {
			const folder = (await api('drive/folders/create', {
				name: 'test',
			}, alice)).body;
			const parentFolder = (await api('drive/folders/create', {
				name: 'parent',
			}, alice)).body;
			await api('drive/folders/update', {
				folderId: parentFolder.id,
				parentId: folder.id,
			}, alice);

			const res = await api('drive/folders/update', {
				folderId: folder.id,
				parentId: parentFolder.id,
			}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('フォルダが循環するような構造にできない(再帰的)', async () => {
			const folderA = (await api('drive/folders/create', {
				name: 'test',
			}, alice)).body;
			const folderB = (await api('drive/folders/create', {
				name: 'test',
			}, alice)).body;
			const folderC = (await api('drive/folders/create', {
				name: 'test',
			}, alice)).body;
			await api('drive/folders/update', {
				folderId: folderB.id,
				parentId: folderA.id,
			}, alice);
			await api('drive/folders/update', {
				folderId: folderC.id,
				parentId: folderB.id,
			}, alice);

			const res = await api('drive/folders/update', {
				folderId: folderA.id,
				parentId: folderC.id,
			}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('フォルダが循環するような構造にできない(自身)', async () => {
			const folderA = (await api('drive/folders/create', {
				name: 'test',
			}, alice)).body;

			const res = await api('drive/folders/update', {
				folderId: folderA.id,
				parentId: folderA.id,
			}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('存在しない親フォルダを設定できない', async () => {
			const folder = (await api('drive/folders/create', {
				name: 'test',
			}, alice)).body;

			const res = await api('drive/folders/update', {
				folderId: folder.id,
				parentId: '000000000000000000000000',
			}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('不正な親フォルダIDで怒られる', async () => {
			const folder = (await api('drive/folders/create', {
				name: 'test',
			}, alice)).body;

			const res = await api('drive/folders/update', {
				folderId: folder.id,
				parentId: 'foo',
			}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('存在しないフォルダを更新できない', async () => {
			const res = await api('drive/folders/update', {
				folderId: '000000000000000000000000',
			}, alice);

			assert.strictEqual(res.status, 400);
		});

		test('不正なフォルダIDで怒られる', async () => {
			const res = await api('drive/folders/update', {
				folderId: 'foo',
			}, alice);

			assert.strictEqual(res.status, 400);
		});
	});

	describe('admin/login-risk/diagnose', () => {
		test('loopback から接続すると verdict が privateIp になる', async () => {
			const res = await api('admin/login-risk/diagnose', {}, alice);

			assert.strictEqual(res.status, 200);
			assert.strictEqual((res.body as any).verdict, 'privateIp');
			assert.strictEqual('socketRemoteAddress' in (res.body as any), false);
		});
	});

	describe('admin/email-validation/dry-run', () => {
		test('管理者は不正な形式の判定結果を取得できる', async () => {
			const res = await api('admin/email-validation/dry-run', { emailAddress: 'not-an-email' }, alice);

			assert.strictEqual(res.status, 200);
			assert.strictEqual((res.body as any).decision, 'block');
			assert.strictEqual((res.body as any).reason, 'format');
			assert.strictEqual((res.body as any).available, false);
		});

		test('管理者は検証ポリシー設定を保存して読み戻せる', async () => {
			const updateRes = await api('admin/update-meta', {
				emailValidationRoleAccountAction: 'requireApproval',
				emailValidationAllowlistDomains: ['false-positive.example'],
			}, alice);
			assert.strictEqual(updateRes.status, 204);

			const metaRes = await api('admin/meta', {}, alice);
			assert.strictEqual(metaRes.status, 200);
			assert.strictEqual((metaRes.body as any).emailValidationRoleAccountAction, 'requireApproval');
			assert.deepStrictEqual((metaRes.body as any).emailValidationAllowlistDomains, ['false-positive.example']);

			await api('admin/update-meta', {
				emailValidationRoleAccountAction: 'logOnly',
				emailValidationAllowlistDomains: [],
			}, alice);
		});

		test('無効な許可ドメインは黙って除外せず拒否する', async () => {
			for (const domain of ['example.com/path', 'example.com:25']) {
				const res = await api('admin/update-meta', {
					emailValidationAllowlistDomains: [domain],
				}, alice);

				assert.strictEqual(res.status, 400);
				assert.strictEqual((res.body as any).error.code, 'INVALID_EMAIL_VALIDATION_ALLOWLIST_DOMAINS');
			}
		});

		test('公開metaはcontact form向けに有効状態を返す', async () => {
			const res = await api('meta', { detail: true });

			assert.strictEqual(res.status, 200);
			assert.strictEqual(typeof (res.body as any).enableActiveEmailValidation, 'boolean');
		});

		test('一般ユーザーは利用できない', async () => {
			const res = await api('admin/email-validation/dry-run', { emailAddress: 'not-an-email' }, bob);

			assert.strictEqual(res.status, 403);
		});
	});

	describe('admin/signup-ip-restriction', () => {
		beforeAll(async () => {
			await api('admin/update-meta', {
				enableSignupIpRestriction: true,
				signupIpUntrustedIpAction: 'block',
			}, alice);
		});

		afterAll(async () => {
			await api('admin/update-meta', {
				enableSignupIpRestriction: false,
				signupIpUntrustedIpAction: 'logOnly',
				signupIpAllowlistAsns: [],
			}, alice);
		});

		test('test-ip はプライベートIPに対する判定を返す', async () => {
			const res = await api('admin/signup-ip-restriction/test-ip', { ip: '127.0.0.1', inviteKind: null }, alice);

			assert.strictEqual(res.status, 200);
			assert.strictEqual((res.body as any).decision, 'block');
			assert.ok((res.body as any).reasons.includes('untrustedIp'));
		});

		test('logs は管理者が配列として取得できる', async () => {
			const res = await api('admin/signup-ip-restriction/logs', {}, alice);

			assert.strictEqual(res.status, 200);
			assert.ok(Array.isArray(res.body));
		});

		test('4バイトASNを保存して読み戻せる', async () => {
			const updateRes = await api('admin/update-meta', {
				signupIpAllowlistAsns: [4294967295],
			}, alice);
			assert.strictEqual(updateRes.status, 204);

			const metaRes = await api('admin/meta', {}, alice);
			assert.strictEqual(metaRes.status, 200);
			assert.deepStrictEqual((metaRes.body as any).signupIpAllowlistAsns, [4294967295]);
		});

		test('一般ユーザーは admin エンドポイントを利用できない', async () => {
			const res = await api('admin/signup-ip-restriction/test-ip', { ip: '127.0.0.1' }, bob);

			assert.strictEqual(res.status, 403);
		});
	});

	describe('admin/update-meta loginRisk', () => {
		test('notify >= stepUp は拒否される', async () => {
			const res = await api('admin/update-meta', {
				loginRiskNotifyThreshold: 50,
				loginRiskStepUpThreshold: 50,
			}, alice);

			assert.strictEqual(res.status, 400);
			assert.strictEqual((res.body as any).error.code, 'INVALID_LOGIN_RISK_THRESHOLDS');
		});

		test('範囲外のしきい値は拒否される', async () => {
			const res = await api('admin/update-meta', { loginRiskNotifyThreshold: 0 }, alice);

			assert.strictEqual(res.status, 400);
		});
	});

	describe('不審なログインの記録', () => {
		async function seedSignins() {
			const connection = await initTestDb(true);
			const Signins = connection.getRepository(MiSignin);
			await Signins.delete({ userId: carol.id });
			const base = { userId: carol.id, ip: '203.0.113.5', headers: {}, country: 'US', asn: 64501 };
			const now = Date.now();
			// 普段どおりのログイン(点数0)、通知相当(点数45)、確認コード要求(点数80)
			await Signins.insert({ ...base, id: genAidx(now - 3000), success: true, riskScore: 0, riskReasons: [], challenge: null });
			await Signins.insert({ ...base, id: genAidx(now - 2000), success: true, riskScore: 45, riskReasons: ['newCountry', 'newAsn'], challenge: null });
			await Signins.insert({ ...base, id: genAidx(now - 1000), success: false, riskScore: 80, riskReasons: ['newDevice', 'newCountry'], challenge: 'emailCode' });
			await connection.destroy();
		}

		async function setMeta(params: { enableLoginRiskDetection: boolean; loginRiskShowDetailsToUser: boolean }) {
			const res = await api('admin/update-meta', params, alice);
			assert.strictEqual(res.status, 204);
		}

		test('管理者は不審な試行だけを見られる', async () => {
			await seedSignins();
			const res = await api('admin/login-risk/user-footprints', { userId: carol.id }, alice);

			assert.strictEqual(res.status, 200);
			assert.deepStrictEqual(res.body.map(s => s.riskScore), [80, 45]);
			assert.deepStrictEqual(res.body[0].riskReasons, ['newDevice', 'newCountry']);
			assert.strictEqual(res.body[0].challenge, 'emailCode');
		});

		test('存在しないユーザーは noSuchUser', async () => {
			const res = await api('admin/login-risk/user-footprints', { userId: '000000000000000000000000' }, alice);

			assert.strictEqual(res.status, 400);
			assert.strictEqual((res.body as any).error.code, 'NO_SUCH_USER');
		});

		test('本人に見せない設定なら、本人は記録を取れない', async () => {
			await seedSignins();
			await setMeta({ enableLoginRiskDetection: true, loginRiskShowDetailsToUser: false });

			const footprints = await api('i/login-risk-footprints', {}, alice);
			assert.strictEqual(footprints.status, 400);
			assert.strictEqual((footprints.body as any).error.code, 'NOT_AVAILABLE');
		});

		test('本人に見せる設定なら、本人は自分の記録を取れる', async () => {
			await setMeta({ enableLoginRiskDetection: true, loginRiskShowDetailsToUser: true });
			const connection = await initTestDb(true);
			const Signins = connection.getRepository(MiSignin);
			await Signins.delete({ userId: alice.id });
			await Signins.insert({ id: genAidx(Date.now()), userId: alice.id, ip: '198.51.100.5', headers: {}, success: false, riskScore: 90, riskReasons: ['tor'], challenge: 'emailCode' });
			await connection.destroy();

			try {
				const footprints = await api('i/login-risk-footprints', {}, alice);
				assert.strictEqual(footprints.status, 200);
				assert.strictEqual(footprints.body.length, 1);
				assert.strictEqual(footprints.body[0].riskScore, 90);

				const history = await api('i/signin-history', {}, alice);
				assert.strictEqual(history.status, 200);
				assert.strictEqual(history.body?.find(s => s.riskScore === 90)?.riskReasons?.[0], 'tor');

				await setMeta({ enableLoginRiskDetection: true, loginRiskShowDetailsToUser: false });
				const hidden = await api('i/signin-history', {}, alice);
				assert.ok(hidden.body?.every(s => s.riskScore === null && (s.riskReasons ?? []).length === 0));
			} finally {
				await setMeta({ enableLoginRiskDetection: false, loginRiskShowDetailsToUser: false });
			}
		});
	});

	describe('admin/update-user-name', () => {
		let moderator: misskey.entities.SignupResponse;
		let target: misskey.entities.SignupResponse;

		beforeAll(async () => {
			moderator = await signup({ username: 'renamemod' });
			target = await signup({ username: 'renametarget' });
			const moderatorRole = await role(alice, { permissionGroup: 'MainModerator' });
			await api('admin/roles/assign', { roleId: moderatorRole.id, userId: moderator.id }, alice);
		});

		test('長すぎる名前は拒否する', async () => {
			const res = await api('admin/update-user-name', { userId: target.id, name: 'a'.repeat(101) }, moderator);

			assert.strictEqual(res.status, 400);
		});

		test('100 文字ちょうどの名前は受け付ける', async () => {
			const res = await api('admin/update-user-name', { userId: target.id, name: 'a'.repeat(100) }, moderator);

			assert.strictEqual(res.status, 204);
		});

		test('存在しないユーザーは NO_SUCH_USER', async () => {
			const res = await api('admin/update-user-name', { userId: '000000000000000000000000', name: 'x' }, moderator);

			assert.strictEqual(res.status, 400);
			assert.strictEqual((res.body as any).error.code, 'NO_SUCH_USER');
		});

		test('モデレーターでなければ使えない', async () => {
			const res = await api('admin/update-user-name', { userId: target.id, name: 'x' }, carol);

			assert.strictEqual(res.status, 403);
		});

		test('変更した名前と絵文字がキャッシュ越しにもすぐ反映される', async () => {
			// 本人の i は認証時にキャッシュしたユーザー情報を返すので、先に一度呼んでキャッシュに載せる
			await api('i', {}, target);

			const res = await api('admin/update-user-name', { userId: target.id, name: '  renamed :blobcat:  ' }, moderator);
			assert.strictEqual(res.status, 204);

			const me = await api('i', {}, target);
			assert.strictEqual(me.body.name, 'renamed :blobcat:');
			const connection = await initTestDb(true);
			const saved = await connection.getRepository(MiUser).findOneByOrFail({ id: target.id });
			assert.deepStrictEqual(saved.emojis, ['blobcat']);
			connection.destroy();
		});

		test('null を送ると名前を消す', async () => {
			const res = await api('admin/update-user-name', { userId: target.id, name: null }, moderator);
			assert.strictEqual(res.status, 204);

			const me = await api('i', {}, target);
			assert.strictEqual(me.body.name, null);
		});

		test('name を省略するとエラーになる (うっかり消さないように)', async () => {
			const res = await api('admin/update-user-name', { userId: target.id } as any, moderator);

			assert.strictEqual(res.status, 400);
		});
	});

	describe('admin/regenerate-user-token', () => {
		let moderator: misskey.entities.SignupResponse;
		let normalUser: misskey.entities.SignupResponse;

		beforeAll(async () => {
			moderator = await signup({ username: 'regenmod' });
			normalUser = await signup({ username: 'regentarget' });
			const moderatorRole = await role(alice, { permissionGroup: 'MainModerator' });
			await api('admin/roles/assign', { roleId: moderatorRole.id, userId: moderator.id }, alice);
		});

		test('モデレーターは管理者のトークンを再発行できない', async () => {
			const res = await api('admin/regenerate-user-token', { userId: alice.id }, moderator);

			assert.strictEqual(res.status, 400);
			assert.strictEqual((res.body as any).error.code, 'ACCESS_DENIED');
		});

		test('モデレーターは一般ユーザーのトークンを再発行できる', async () => {
			const res = await api('admin/regenerate-user-token', { userId: normalUser.id }, moderator);

			assert.strictEqual(res.status, 204);
		});

		test('モデレーターは管理者の名前を変えられない', async () => {
			const res = await api('admin/update-user-name', { userId: alice.id, name: 'renamed' }, moderator);

			assert.strictEqual(res.status, 400);
			assert.strictEqual((res.body as any).error.code, 'ACCESS_DENIED');
		});

		test('モデレーターは他のモデレーターのトークン再発行も名前変更もできない', async () => {
			const otherModerator = await signup({ username: 'regenmod2' });
			const moderatorRole2 = await role(alice, { permissionGroup: 'MainModerator' });
			await api('admin/roles/assign', { roleId: moderatorRole2.id, userId: otherModerator.id }, alice);

			const regen = await api('admin/regenerate-user-token', { userId: otherModerator.id }, moderator);
			assert.strictEqual(regen.status, 400);
			assert.strictEqual((regen.body as any).error.code, 'ACCESS_DENIED');

			const rename = await api('admin/update-user-name', { userId: otherModerator.id, name: 'renamed' }, moderator);
			assert.strictEqual(rename.status, 400);
			assert.strictEqual((rename.body as any).error.code, 'ACCESS_DENIED');

			// 管理者ならできる
			const byAdmin = await api('admin/update-user-name', { userId: otherModerator.id, name: 'renamed by admin' }, alice);
			assert.strictEqual(byAdmin.status, 204);
		});

		test('存在しないユーザーは noSuchUser', async () => {
			const res = await api('admin/regenerate-user-token', { userId: '000000000000000000000000' }, moderator);

			assert.strictEqual(res.status, 400);
			assert.strictEqual((res.body as any).error.code, 'NO_SUCH_USER');
		});
	});

	describe('トークン失効の制御', () => {
		test('admin/reset-password は既定でトークンを失効させない', async () => {
			const target = await signup();
			const appToken = await createAppToken(target, ['read:account']);

			const res = await api('admin/reset-password', { userId: target.id }, alice);
			assert.strictEqual(res.status, 200);

			const me = await api('i', {}, target);
			assert.strictEqual(me.status, 200);
			const appMe = await api('i', {}, { token: appToken, bearer: true });
			assert.strictEqual(appMe.status, 200);
		});

		test('admin/reset-password revokeTokens: true でトークンが失効する', async () => {
			const target = await signup();
			const appToken = await createAppToken(target, ['read:account']);

			const res = await api('admin/reset-password', { userId: target.id, revokeTokens: true }, alice);
			assert.strictEqual(res.status, 200);

			const me = await api('i', {}, target);
			assert.strictEqual(me.status, 401);
			const appMe = await api('i', {}, { token: appToken, bearer: true });
			assert.strictEqual(appMe.status, 401);
		});

		test('i/change-password は既定でトークンを失効させない', async () => {
			const target = await signup();
			const appToken = await createAppToken(target, ['read:account']);

			const res = await api('i/change-password', { currentPassword: 'test', newPassword: 'test2' }, target);
			assert.strictEqual(res.status, 204);

			const me = await api('i', {}, target);
			assert.strictEqual(me.status, 200);
			const appMe = await api('i', {}, { token: appToken, bearer: true });
			assert.strictEqual(appMe.status, 200);
		});

		test('i/change-password revokeTokens: true でトークンが失効する', async () => {
			const target = await signup();
			const appToken = await createAppToken(target, ['read:account']);

			const res = await api('i/change-password', { currentPassword: 'test', newPassword: 'test2', revokeTokens: true }, target);
			assert.strictEqual(res.status, 204);

			const me = await api('i', {}, target);
			assert.strictEqual(me.status, 401);
			const appMe = await api('i', {}, { token: appToken, bearer: true });
			assert.strictEqual(appMe.status, 401);
		});

		test('i/regenerate-token-force でトークンが失効する', async () => {
			const target = await signup();
			const appToken = await createAppToken(target, ['read:account']);

			const res = await api('i/regenerate-token-force', { password: 'test' }, target);
			assert.strictEqual(res.status, 204);

			const me = await api('i', {}, target);
			assert.strictEqual(me.status, 401);
			const appMe = await api('i', {}, { token: appToken, bearer: true });
			assert.strictEqual(appMe.status, 401);
		});

		test('i/regenerate-token-force はパスワードが違うと失敗する', async () => {
			const target = await signup();
			const appToken = await createAppToken(target, ['read:account']);

			const res = await api('i/regenerate-token-force', { password: 'wrong' }, target);
			assert.strictEqual(res.status, 400);
			assert.strictEqual(castAsError(res.body as any).error.code, 'INCORRECT_PASSWORD');

			const me = await api('i', {}, target);
			assert.strictEqual(me.status, 200);
			const appMe = await api('i', {}, { token: appToken, bearer: true });
			assert.strictEqual(appMe.status, 200);
		});

		test('admin/regenerate-user-token revokeAccessTokens: true でトークンが失効する', async () => {
			const target = await signup();
			const appToken = await createAppToken(target, ['read:account']);

			const res = await api('admin/regenerate-user-token', { userId: target.id, revokeAccessTokens: true }, alice);
			assert.strictEqual(res.status, 204);

			const me = await api('i', {}, target);
			assert.strictEqual(me.status, 401);
			const appMe = await api('i', {}, { token: appToken, bearer: true });
			assert.strictEqual(appMe.status, 401);
		});

		test('admin/regenerate-user-token は既定でアクセストークンを失効させない', async () => {
			const target = await signup();
			const appToken = await createAppToken(target, ['read:account']);

			const res = await api('admin/regenerate-user-token', { userId: target.id }, alice);
			assert.strictEqual(res.status, 204);

			const me = await api('i', {}, target);
			assert.strictEqual(me.status, 401);
			const appMe = await api('i', {}, { token: appToken, bearer: true });
			assert.strictEqual(appMe.status, 200);
		});

		async function seedPasswordResetRequest(userId: string, token: string): Promise<void> {
			const connection = await initTestDb(true);
			const requests = connection.getRepository(MiPasswordResetRequest);
			await requests.insert({ id: genAidx(Date.now()), token, userId });
			await connection.destroy();
		}

		test('reset-password は既定でトークンを失効させない', async () => {
			const target = await signup();
			const appToken = await createAppToken(target, ['read:account']);
			const resetToken = randomUUID();
			await seedPasswordResetRequest(target.id, resetToken);

			const res = await api('reset-password', { token: resetToken, password: 'new-password' });
			assert.strictEqual(res.status, 204);

			const me = await api('i', {}, target);
			assert.strictEqual(me.status, 200);
			const appMe = await api('i', {}, { token: appToken, bearer: true });
			assert.strictEqual(appMe.status, 200);
		});

		test('reset-password revokeTokens: true でトークンが失効する', async () => {
			const target = await signup();
			const appToken = await createAppToken(target, ['read:account']);
			const resetToken = randomUUID();
			await seedPasswordResetRequest(target.id, resetToken);

			const res = await api('reset-password', { token: resetToken, password: 'new-password', revokeTokens: true });
			assert.strictEqual(res.status, 204);

			const me = await api('i', {}, target);
			assert.strictEqual(me.status, 401);
			const appMe = await api('i', {}, { token: appToken, bearer: true });
			assert.strictEqual(appMe.status, 401);
		});
	});

	describe('admin/clear-suspicious-login-flag', () => {
		test('存在しないユーザーは noSuchUser', async () => {
			const res = await api('admin/clear-suspicious-login-flag', { userId: '000000000000000000000000' }, alice);

			assert.strictEqual(res.status, 400);
			assert.strictEqual((res.body as any).error.code, 'NO_SUCH_USER');
		});

		test('他のユーザーのフラグを外せる', async () => {
			const connection = await initTestDb(true);
			const Users = connection.getRepository(MiUser);
			await Users.update(carol.id, { suspiciousLoginDetectedAt: new Date() });

			const res = await api('admin/clear-suspicious-login-flag', { userId: carol.id }, alice);

			assert.strictEqual(res.status, 204);
			const updated = await Users.findOneByOrFail({ id: carol.id });
			assert.strictEqual(updated.suspiciousLoginDetectedAt, null);
			connection.destroy();
		});

		test('自分のフラグは外せない', async () => {
			const connection = await initTestDb(true);
			const Users = connection.getRepository(MiUser);
			await Users.update(alice.id, { suspiciousLoginDetectedAt: new Date() });

			const res = await api('admin/clear-suspicious-login-flag', { userId: alice.id }, alice);

			assert.strictEqual(res.status, 400);
			assert.strictEqual((res.body as any).error.code, 'CANNOT_CLEAR_OWN_FLAG');
			const unchanged = await Users.findOneByOrFail({ id: alice.id });
			assert.notStrictEqual(unchanged.suspiciousLoginDetectedAt, null);
			await Users.update(alice.id, { suspiciousLoginDetectedAt: null });
			connection.destroy();
		});
	});

	describe('notes/replies', () => {
		test('自分に閲覧権限のない投稿は含まれない', async () => {
			const alicePost = await post(alice, {
				text: 'foo',
			});

			await post(bob, {
				replyId: alicePost.id,
				text: 'bar',
				visibility: 'specified',
				visibleUserIds: [alice.id],
			});

			const res = await api('notes/replies', {
				noteId: alicePost.id,
			}, carol);

			assert.strictEqual(res.status, 200);
			assert.strictEqual(Array.isArray(res.body), true);
			assert.strictEqual(res.body.length, 0);
		});
	});

	describe('notes/timeline', () => {
		test('フォロワー限定投稿が含まれる', async () => {
			await api('following/create', {
				userId: carol.id,
			}, dave);

			const carolPost = await post(carol, {
				text: 'foo',
				visibility: 'followers',
			});

			await vi.waitFor(async () => {
				const res = await api('notes/timeline', {}, dave);

				assert.strictEqual(res.status, 200);
				assert.strictEqual(Array.isArray(res.body), true);
				assert.strictEqual(res.body.length, 1);
				assert.strictEqual(res.body[0].id, carolPost.id);
			}, waitForPushToTlOptions);
		});
	});

	describe('URL preview', () => {
		test('Error from summaly becomes HTTP 422', async () => {
			const res = await simpleGet('/url?url=https://e:xample.com');
			assert.strictEqual(res.status, 422);
			assert.strictEqual(res.body.error.code, 'URL_PREVIEW_FAILED');
		});
	});

	describe('パーソナルメモ機能のテスト', () => {
		test('他者に関するメモを更新できる', async () => {
			const memo = '10月まで低浮上とのこと。';

			const res1 = await api('users/update-memo', {
				memo,
				userId: bob.id,
			}, alice);

			const res2 = await api('users/show', {
				userId: bob.id,
			}, alice);
			assert.strictEqual(res1.status, 204);
			assert.strictEqual((res2.body as unknown as { memo: string })?.memo, memo);
		});

		test('自分に関するメモを更新できる', async () => {
			const memo = 'チケットを月末までに買う。';

			const res1 = await api('users/update-memo', {
				memo,
				userId: alice.id,
			}, alice);

			const res2 = await api('users/show', {
				userId: alice.id,
			}, alice);
			assert.strictEqual(res1.status, 204);
			assert.strictEqual((res2.body as unknown as { memo: string })?.memo, memo);
		});

		test('メモを削除できる', async () => {
			const memo = '10月まで低浮上とのこと。';

			await api('users/update-memo', {
				memo,
				userId: bob.id,
			}, alice);

			await api('users/update-memo', {
				memo: '',
				userId: bob.id,
			}, alice);

			const res = await api('users/show', {
				userId: bob.id,
			}, alice);

			// memoには常に文字列かnullが入っている(5cac151)
			assert.strictEqual((res.body as unknown as { memo: string | null }).memo, null);
		});

		test('メモは個人ごとに独立して保存される', async () => {
			const memoAliceToBob = '10月まで低浮上とのこと。';
			const memoCarolToBob = '例の件について今度問いただす。';

			await Promise.all([
				api('users/update-memo', {
					memo: memoAliceToBob,
					userId: bob.id,
				}, alice),
				api('users/update-memo', {
					memo: memoCarolToBob,
					userId: bob.id,
				}, carol),
			]);

			const [resAlice, resCarol] = await Promise.all([
				api('users/show', {
					userId: bob.id,
				}, alice),
				api('users/show', {
					userId: bob.id,
				}, carol),
			]);

			assert.strictEqual((resAlice.body as unknown as { memo: string }).memo, memoAliceToBob);
			assert.strictEqual((resCarol.body as unknown as { memo: string }).memo, memoCarolToBob);
		});
	});
});
