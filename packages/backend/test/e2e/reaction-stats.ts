/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import * as Redis from 'ioredis';
import { beforeAll, describe, test } from 'vitest';
import { loadConfig } from '@/config.js';
import { api, initTestDb, post, signup, successfulApiCall } from '../utils.js';
import type * as misskey from 'misskey-js';

describe('reaction stats', () => {
	let alice: misskey.entities.SignupResponse;
	let bob: misskey.entities.SignupResponse;
	let carol: misskey.entities.SignupResponse;

	beforeAll(async () => {
		const db = await initTestDb(true);
		alice = await signup({ username: 'reaction_stats_alice' });
		bob = await signup({ username: 'reaction_stats_bob' });
		carol = await signup({ username: 'reaction_stats_carol' });

		const note1 = await post(bob, { text: 'reaction stats 1' });
		const note2 = await post(bob, { text: 'reaction stats 2' });
		const note3 = await post(bob, { text: 'reaction stats 3' });
		const publicNonLtlNote = await post(bob, { text: 'reaction stats public non ltl', visibility: 'public_non_ltl' });
		const homeNote = await post(bob, { text: 'reaction stats home', visibility: 'home' });
		const followersNote = await post(bob, { text: 'reaction stats followers', visibility: 'followers' });
		const specifiedNote = await post(bob, { text: 'reaction stats specified', visibility: 'specified', visibleUserIds: [carol.id] });

		await successfulApiCall({ endpoint: 'notes/reactions/create', parameters: { noteId: note1.id, reaction: '🎉' }, user: alice });
		await successfulApiCall({ endpoint: 'notes/reactions/create', parameters: { noteId: note2.id, reaction: '🎉' }, user: alice });
		await successfulApiCall({ endpoint: 'notes/reactions/create', parameters: { noteId: note3.id, reaction: '👍' }, user: alice });

		await db.query('INSERT INTO note_reaction (id, "userId", "noteId", reaction) VALUES ($1, $2, $3, $4), ($5, $2, $6, $7)', [
			'statsprobe0001', bob.id, note1.id, ':probe@remote.example:',
			'statsprobe0002', note2.id, ':probe:',
		]);
		await db.query('INSERT INTO note_reaction (id, "userId", "noteId", reaction) VALUES ($1, $2, $3, $4), ($5, $2, $6, $4), ($7, $2, $8, $9), ($10, $2, $11, $9), ($12, $2, $3, $13)', [
			'statsincl0001', carol.id, publicNonLtlNote.id, ':included:',
			'statsincl0002', homeNote.id,
			'statsrestr001', followersNote.id, ':restricted:',
			'statsrestr002', specifiedNote.id,
			'statsronly001', ':remoteonly@remote.example:',
		]);

		const config = loadConfig();
		const redis = new Redis.Redis(config.redis);
		await redis.del('kvcache:reactionStatsV2:site');
		redis.disconnect();
		await db.destroy();
	}, 1000 * 60 * 2);

	test('ユーザー別統計を正確な集計付きで返す', async () => {
		const res = await successfulApiCall({
			endpoint: 'reaction-stats',
			parameters: { scope: 'user' },
			user: alice,
		});

		assert.strictEqual(res.scope, 'user');
		assert.strictEqual(res.totalCount, 3);
		assert.strictEqual(res.uniqueCount, 2);
		assert.strictEqual(res.hiddenTypesCount, 0);
		assert.strictEqual(res.items.length, 2);
		assert.deepStrictEqual(res.items[0], {
			rank: 1,
			reaction: '🎉',
			count: 2,
			percentage: 66.7,
		});
		assert.strictEqual(res.items[1].reaction, '👍');
		assert.strictEqual(res.items[1].count, 1);
		assert.strictEqual(res.items[1].percentage, 33.3);
		assert.ok(!Number.isNaN(Date.parse(res.generatedAt)));
	});

	test('limit で上位件数を絞り込みつつ全体集計を維持する', async () => {
		const res = await successfulApiCall({
			endpoint: 'reaction-stats',
			parameters: { scope: 'user', limit: 1 },
			user: alice,
		});

		assert.strictEqual(res.totalCount, 3);
		assert.strictEqual(res.uniqueCount, 2);
		assert.strictEqual(res.hiddenTypesCount, 1);
		assert.strictEqual(res.items.length, 1);
		assert.strictEqual(res.items[0].reaction, '🎉');
	});

	test('offset で次の順位から取得できる', async () => {
		const res = await successfulApiCall({
			endpoint: 'reaction-stats',
			parameters: { scope: 'user', limit: 1, offset: 1 },
			user: alice,
		});

		assert.strictEqual(res.totalCount, 3);
		assert.strictEqual(res.uniqueCount, 2);
		assert.strictEqual(res.hiddenTypesCount, 0);
		assert.deepStrictEqual(res.items[0], {
			rank: 2,
			reaction: '👍',
			count: 1,
			percentage: 33.3,
		});
	});

	test('同名カスタム絵文字はホスト違いでも合算する', async () => {
		const res = await successfulApiCall({
			endpoint: 'reaction-stats',
			parameters: { scope: 'user' },
			user: bob,
		});

		assert.deepStrictEqual(res.items.find(item => item.reaction === ':probe:'), {
			rank: 1,
			reaction: ':probe:',
			count: 2,
			percentage: 100,
		});
		assert.strictEqual(res.items.some(item => item.reaction.includes('@remote.example')), false);
	});

	test('ユーザー別統計は自分の限定公開ノートへのリアクションも含める', async () => {
		const res = await successfulApiCall({
			endpoint: 'reaction-stats',
			parameters: { scope: 'user' },
			user: carol,
		});

		assert.strictEqual(res.totalCount, 5);
		assert.strictEqual(res.uniqueCount, 3);
		assert.strictEqual(res.items.find(item => item.reaction === ':restricted:')?.count, 2);
	});

	test('サーバー全体統計は限定公開ノートを除外する', async () => {
		const res = await successfulApiCall({
			endpoint: 'reaction-stats',
			parameters: { scope: 'site' },
			user: alice,
		});

		assert.strictEqual(res.items.find(item => item.reaction === ':included:')?.count, 2);
		assert.strictEqual(res.items.find(item => item.reaction === ':remoteonly@remote.example:')?.count, 1);
		assert.strictEqual(res.items.some(item => item.reaction === ':restricted:'), false);
	});

	test('サーバー全体統計を返す', async () => {
		const res = await successfulApiCall({
			endpoint: 'reaction-stats',
			parameters: { scope: 'site' },
			user: alice,
		});

		assert.strictEqual(res.scope, 'site');
		assert.ok(res.totalCount >= 3);
		assert.ok(res.uniqueCount >= 2);
		assert.ok(res.items.some(item => item.reaction === '🎉'));
	});

	test('未認証では利用できない', async () => {
		const res = await api('reaction-stats', { scope: 'user' });
		assert.strictEqual(res.status, 401);
	});
});
