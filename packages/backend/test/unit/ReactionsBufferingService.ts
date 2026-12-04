/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as assert from 'assert';
import { describe, test, vi } from 'vitest';

import { ReactionsBufferingService } from '@/core/ReactionsBufferingService.js';

describe('ReactionsBufferingService', () => {
	describe('bake', () => {
		function createHarness(deltas: Record<string, string>, pairs: string[] = []) {
			const queries: Array<{ sqlFactory: () => string; parameters: Record<string, string | number> }> = [];

			const redisForReactions = {
				scan: vi.fn().mockResolvedValue(['0', ['testprefix:reactionsBufferDeltas:n1']]),
				pipeline: vi.fn(() => {
					const ops: string[] = [];
					const self: Record<string, unknown> = {};
					for (const op of ['hincrby', 'zadd', 'zremrangebyrank', 'zrem', 'del', 'hgetall', 'zrange']) {
						self[op] = vi.fn(() => {
							ops.push(op);
							return self;
						});
					}
					self.exec = vi.fn(async () => ops.map(op => {
						if (op === 'hgetall') return [null, deltas];
						if (op === 'zrange') return [null, pairs];
						return [null, null];
					}));
					return self;
				}),
			};

			const service = new ReactionsBufferingService(
				{ redis: { prefix: 'testprefix' } } as never,
				{ on: vi.fn() } as never,
				redisForReactions as never,
				{
					createQueryBuilder: () => ({
						update: () => ({
							set: (values: { reactions: () => string }) => ({
								where: () => ({
									setParameters: (parameters: Record<string, string | number>) => ({
										execute: vi.fn(async () => {
											queries.push({ sqlFactory: values.reactions, parameters });
										}),
									}),
								}),
							}),
						}),
					}),
				} as never,
			);

			return { service, queries };
		}

		test('複数種類の差分は || ではなくネストした jsonb_set で累積する', async () => {
			const { service, queries } = createHarness({ '👍': '1', '🎉': '1' });

			await service.bake();

			assert.strictEqual(queries.length, 1);
			const sql = queries[0].sqlFactory();
			// || で結合すると右側の JSON が左側の全キーを上書きし、片方の種類の差分が失われる
			assert.ok(!sql.includes('||'), `sql must not concatenate per-reaction JSONs: ${sql}`);
			assert.ok(sql.startsWith('jsonb_set(jsonb_set('), `sql must nest jsonb_set calls: ${sql}`);
			assert.deepStrictEqual(queries[0].parameters, {
				reaction0: '👍',
				count0: 1,
				reaction1: '🎉',
				count1: 1,
			});
		});

		test('差分が1種類でもネスト構造で生成される', async () => {
			const { service, queries } = createHarness({ '👍': '-1' });

			await service.bake();

			assert.strictEqual(queries.length, 1);
			const sql = queries[0].sqlFactory();
			assert.ok(!sql.includes('||'), `sql must not concatenate per-reaction JSONs: ${sql}`);
			assert.ok(sql.startsWith('jsonb_set("reactions"'), `sql must update reactions column: ${sql}`);
		});
	});
});
