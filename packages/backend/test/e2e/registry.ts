/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { describe, beforeAll, test } from 'vitest';
import { api, castAsError, createAppToken, signup, successfulApiCall } from '../utils.js';
import type * as misskey from 'misskey-js';

describe('Registry', () => {
	let alice: misskey.entities.SignupResponse;
	let bob: misskey.entities.SignupResponse;

	const scope = ['client', 'preferences', 'v2', 'test'];

	beforeAll(async () => {
		alice = await signup({ username: 'alice' });
		bob = await signup({ username: 'bob' });
	}, 1000 * 60 * 2);

	test('expectedRevision null で作成できる', async () => {
		const res = await successfulApiCall({
			endpoint: 'i/registry/set',
			parameters: {
				scope,
				key: 'create',
				value: { version: 1 },
				expectedRevision: null,
			},
			user: alice,
		});

		assert.strictEqual(res.revision, 1);
		assert.strictEqual(typeof res.updatedAt, 'string');
	});

	test('expectedRevision null の再作成はconflictになる', async () => {
		const createKey = 'create-conflict';
		await successfulApiCall({
			endpoint: 'i/registry/set',
			parameters: {
				scope,
				key: createKey,
				value: { version: 1 },
				expectedRevision: null,
			},
			user: alice,
		});

		const res = await api('i/registry/set', {
			scope,
			key: createKey,
			value: { version: 2 },
			expectedRevision: null,
		}, alice);

		assert.strictEqual(res.status, 400);
		assert.strictEqual(castAsError(res.body).error.code, 'REGISTRY_CONFLICT');
		assert.strictEqual(castAsError(res.body).error.info.current.revision, 1);
		assert.deepStrictEqual(castAsError(res.body).error.info.current.value, { version: 1 });
	});

	test('read権限のないアプリトークンのconflict応答には保存値を含めない', async () => {
		const writeOnlyToken = await createAppToken(alice, ['write:account']);
		const writeOnlyUser = { token: writeOnlyToken };
		const key = 'write-only-conflict';

		await successfulApiCall({
			endpoint: 'i/registry/set',
			parameters: {
				scope,
				key,
				value: { secret: 'hidden' },
				expectedRevision: null,
			},
			user: writeOnlyUser,
		});

		const res = await api('i/registry/set', {
			scope,
			key,
			value: { secret: 'updated' },
			expectedRevision: null,
		}, writeOnlyUser);

		assert.strictEqual(res.status, 400);
		assert.strictEqual(castAsError(res.body).error.code, 'REGISTRY_CONFLICT');
		assert.strictEqual(castAsError(res.body).error.info.current.revision, 1);
		assert.strictEqual(castAsError(res.body).error.info.current.value, undefined);
	});

	test('read権限のあるアプリトークンのconflict応答には保存値を含める', async () => {
		const readWriteToken = await createAppToken(alice, ['read:account', 'write:account']);
		const readWriteUser = { token: readWriteToken };
		const key = 'read-write-conflict';

		await successfulApiCall({
			endpoint: 'i/registry/set',
			parameters: {
				scope,
				key,
				value: { version: 1 },
				expectedRevision: null,
			},
			user: readWriteUser,
		});

		const res = await api('i/registry/set', {
			scope,
			key,
			value: { version: 2 },
			expectedRevision: null,
		}, readWriteUser);

		assert.strictEqual(res.status, 400);
		assert.strictEqual(castAsError(res.body).error.code, 'REGISTRY_CONFLICT');
		assert.deepStrictEqual(castAsError(res.body).error.info.current.value, { version: 1 });
	});

	test('expectedRevisionが一致すれば更新できる', async () => {
		const updateKey = 'update-match';
		await successfulApiCall({
			endpoint: 'i/registry/set',
			parameters: {
				scope,
				key: updateKey,
				value: { version: 1 },
				expectedRevision: null,
			},
			user: alice,
		});

		const res = await successfulApiCall({
			endpoint: 'i/registry/set',
			parameters: {
				scope,
				key: updateKey,
				value: { version: 2 },
				expectedRevision: 1,
			},
			user: alice,
		});

		assert.strictEqual(res.revision, 2);
	});

	test('expectedRevisionが古ければconflictになる', async () => {
		const staleKey = 'stale-conflict';
		await successfulApiCall({
			endpoint: 'i/registry/set',
			parameters: {
				scope,
				key: staleKey,
				value: { version: 1 },
				expectedRevision: null,
			},
			user: alice,
		});
		await successfulApiCall({
			endpoint: 'i/registry/set',
			parameters: {
				scope,
				key: staleKey,
				value: { version: 2 },
				expectedRevision: 1,
			},
			user: alice,
		});

		const res = await api('i/registry/set', {
			scope,
			key: staleKey,
			value: { version: 3 },
			expectedRevision: 1,
		}, alice);

		assert.strictEqual(res.status, 400);
		assert.strictEqual(castAsError(res.body).error.code, 'REGISTRY_CONFLICT');
		assert.strictEqual(castAsError(res.body).error.info.current.revision, 2);
		assert.deepStrictEqual(castAsError(res.body).error.info.current.value, { version: 2 });
	});

	test('expectedRevision省略時は従来通りupsertできる', async () => {
		const upsertKey = 'legacy-upsert';
		await successfulApiCall({
			endpoint: 'i/registry/set',
			parameters: {
				scope,
				key: upsertKey,
				value: { version: 1 },
				expectedRevision: null,
			},
			user: alice,
		});

		const res = await successfulApiCall({
			endpoint: 'i/registry/set',
			parameters: {
				scope,
				key: upsertKey,
				value: { version: 2 },
			},
			user: alice,
		});

		assert.strictEqual(res.revision, 2);
	});

	test('文字列・配列・primitiveをJSON型のまま保存できる', async () => {
		const cases = [
			['plain-string', 'plain memo'],
			['json-looking-string', '{"version":1}'],
			['array-value', [1, 'two', false]],
			['null-value', null],
			['boolean-value', true],
			['number-value', 42],
		] as const;

		for (const [caseKey, value] of cases) {
			await successfulApiCall({
				endpoint: 'i/registry/set',
				parameters: {
					scope,
					key: caseKey,
					value,
					expectedRevision: null,
				},
				user: alice,
			});

			const detail = await successfulApiCall({
				endpoint: 'i/registry/get-detail',
				parameters: { scope, key: caseKey },
				user: alice,
			});
			assert.deepStrictEqual(detail.value, value);
		}
	});

	test('detail endpointsがrevisionを返す', async () => {
		const detailKey = 'detail';
		await successfulApiCall({
			endpoint: 'i/registry/set',
			parameters: {
				scope,
				key: detailKey,
				value: { version: 1 },
				expectedRevision: null,
			},
			user: alice,
		});

		const detail = await successfulApiCall({
			endpoint: 'i/registry/get-detail',
			parameters: { scope, key: detailKey },
			user: alice,
		});
		assert.strictEqual(detail.revision, 1);
		assert.deepStrictEqual(detail.value, { version: 1 });

		const allDetail = await successfulApiCall({
			endpoint: 'i/registry/get-all-detail',
			parameters: { scope },
			user: alice,
		});
		const item = allDetail.items.find(x => x.key === detailKey);
		assert.ok(item);
		assert.strictEqual(item.revision, 1);
		assert.deepStrictEqual(item.value, { version: 1 });
		assert.strictEqual(typeof item.updatedAt, 'string');
	});

	test('同じscope/keyをユーザーごとに独立して保存できる', async () => {
		const sharedKey = 'user-independent';
		await successfulApiCall({
			endpoint: 'i/registry/set',
			parameters: {
				scope,
				key: sharedKey,
				value: { owner: 'alice' },
				expectedRevision: null,
			},
			user: alice,
		});

		const res = await successfulApiCall({
			endpoint: 'i/registry/set',
			parameters: {
				scope,
				key: sharedKey,
				value: { owner: 'bob' },
				expectedRevision: null,
			},
			user: bob,
		});
		assert.strictEqual(res.revision, 1);

		const aliceDetail = await successfulApiCall({
			endpoint: 'i/registry/get-detail',
			parameters: { scope, key: sharedKey },
			user: alice,
		});
		assert.strictEqual(aliceDetail.revision, 1);
		assert.deepStrictEqual(aliceDetail.value, { owner: 'alice' });

		const bobDetail = await successfulApiCall({
			endpoint: 'i/registry/get-detail',
			parameters: { scope, key: sharedKey },
			user: bob,
		});
		assert.strictEqual(bobDetail.revision, 1);
		assert.deepStrictEqual(bobDetail.value, { owner: 'bob' });
	});

	test('削除して再作成しても古いrevisionで更新できない', async () => {
		const recreateKey = 'recreate';

		const created = await successfulApiCall({
			endpoint: 'i/registry/set',
			parameters: {
				scope,
				key: recreateKey,
				value: { version: 1 },
				expectedRevision: null,
			},
			user: alice,
		});
		assert.strictEqual(created.revision, 1);

		await successfulApiCall({
			endpoint: 'i/registry/remove',
			parameters: { scope, key: recreateKey },
			user: alice,
		});

		const keys = await successfulApiCall({
			endpoint: 'i/registry/keys',
			parameters: { scope },
			user: alice,
		});
		assert.strictEqual(keys.includes(recreateKey), false);

		const recreated = await successfulApiCall({
			endpoint: 'i/registry/set',
			parameters: {
				scope,
				key: recreateKey,
				value: { version: 2 },
				expectedRevision: null,
			},
			user: alice,
		});
		assert.strictEqual(recreated.revision, 3);

		const stale = await api('i/registry/set', {
			scope,
			key: recreateKey,
			value: { version: 'stale' },
			expectedRevision: 1,
		}, alice);
		assert.strictEqual(stale.status, 400);
		assert.strictEqual(castAsError(stale.body).error.code, 'REGISTRY_CONFLICT');

		const updated = await successfulApiCall({
			endpoint: 'i/registry/set',
			parameters: {
				scope,
				key: recreateKey,
				value: { version: 3 },
				expectedRevision: 3,
			},
			user: alice,
		});
		assert.strictEqual(updated.revision, 4);
	});

	test('上限を超える値は拒否される', async () => {
		const res = await api('i/registry/set', {
			scope,
			key: 'too-large',
			value: 'x'.repeat(768 * 1024),
			expectedRevision: null,
		}, alice);

		assert.strictEqual(res.status, 400);
		assert.strictEqual(castAsError(res.body).error.code, 'REGISTRY_VALUE_TOO_LARGE');
		assert.strictEqual(castAsError(res.body).error.info.maxSize, 768 * 1024);
	});

	test('domainありとdomainなしを分けて保存できる', async () => {
		const domainKey = 'domain-separated';
		const withoutDomain = await successfulApiCall({
			endpoint: 'i/registry/set',
			parameters: {
				scope,
				key: domainKey,
				value: { domain: null },
				expectedRevision: null,
			},
			user: alice,
		});
		assert.strictEqual(withoutDomain.revision, 1);

		const withDomain = await successfulApiCall({
			endpoint: 'i/registry/set',
			parameters: {
				scope,
				key: domainKey,
				value: { domain: 'app' },
				domain: 'app',
				expectedRevision: null,
			},
			user: alice,
		});
		assert.strictEqual(withDomain.revision, 1);

		const nullDomainDetail = await successfulApiCall({
			endpoint: 'i/registry/get-detail',
			parameters: { scope, key: domainKey },
			user: alice,
		});
		assert.deepStrictEqual(nullDomainDetail.value, { domain: null });

		const appDomainDetail = await successfulApiCall({
			endpoint: 'i/registry/get-detail',
			parameters: { scope, key: domainKey, domain: 'app' },
			user: alice,
		});
		assert.deepStrictEqual(appDomainDetail.value, { domain: 'app' });
	});
});
