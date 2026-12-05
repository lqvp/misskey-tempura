/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { IdService } from '@/core/IdService.js';
import { LlmUsageService, llmUsageRetentionLockKey } from '@tempura/backend/core/LlmUsageService.js';
import { MiLlmUsageDaily } from '@/models/_.js';
import type { Config } from '@/config.js';
import type { LlmUsageDailyRepository, MiMeta } from '@/models/_.js';
import { api, failedApiCall, initTestDb, signup, successfulApiCall } from '../utils.js';
import type * as misskey from 'misskey-js';

describe('LLM usage statistics', () => {
	let admin: misskey.entities.SignupResponse;
	let user: misskey.entities.SignupResponse;
	let originalRetentionMonths: number;
	let originalStartedAt: string;

	const now = new Date();
	const year = now.getUTCFullYear();
	const month = now.getUTCMonth() + 1;
	const date = new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10);

	beforeAll(async () => {
		const db = await initTestDb(true);
		admin = await signup({ username: 'llm_usage_admin' });
		user = await signup({ username: 'llm_usage_user' });

		const meta = await successfulApiCall({ endpoint: 'admin/meta', parameters: {}, user: admin });
		originalRetentionMonths = meta.llmUsageRetentionMonths;
		originalStartedAt = meta.llmUsageStartedAt;

		await db.getRepository(MiLlmUsageDaily).insert({
			id: 'llmusagetest00000000000001',
			date,
			userId: user.id,
			purpose: 'note-summary',
			model: 'test-model',
			requests: '3',
			successes: '2',
			failures: '1',
			inputTokens: '30',
			inputTokenSamples: '2',
			outputTokens: '60',
			outputTokenSamples: '2',
			thinkingTokens: '7',
			thinkingTokenSamples: '1',
			cachedTokens: '5',
			cachedTokenSamples: '1',
			totalTokens: '90',
			totalTokenSamples: '2',
		});
		await db.destroy();
	}, 1000 * 60 * 2);

	afterAll(async () => {
		if (admin == null || originalRetentionMonths == null) return;
		await api('admin/update-meta', { llmUsageRetentionMonths: originalRetentionMonths }, admin);
	});

	test('月次概要を bigint を失わない decimal string で返す', async () => {
		const res = await successfulApiCall({
			endpoint: 'admin/llm-usage/overview',
			parameters: { year, month },
			user: admin,
		});

		assert.strictEqual(res.timezone, 'UTC');
		assert.strictEqual(res.retentionMonths, originalRetentionMonths);
		assert.strictEqual(res.startedAt, originalStartedAt);
		assert.strictEqual(res.uniqueUsers, '1');
		assert.strictEqual(res.summary.requests, '3');
		assert.strictEqual(res.summary.successes, '2');
		assert.strictEqual(res.summary.failures, '1');
		assert.strictEqual(res.summary.tokens.input.value, '30');
		assert.strictEqual(res.summary.tokens.output.value, '60');
		assert.strictEqual(res.summary.tokens.thinking.value, '7');
		assert.strictEqual(res.summary.tokens.cached.value, '5');
		assert.strictEqual(res.summary.tokens.total.value, '90');
		assert.strictEqual(res.daily.length, 1);
		assert.strictEqual(res.daily[0].date, date);
		assert.strictEqual(res.byPurpose[0].purpose, 'note-summary');
		assert.strictEqual(res.byModel[0].model, 'test-model');
		assert.strictEqual(Object.hasOwn(res.summary, 'prompt'), false);
		assert.strictEqual(Object.hasOwn(res.summary, 'text'), false);
	});

	test('同じ集計キーへの記録を実データベースで加算する', async () => {
		const db = await initTestDb(true);
		try {
			const service = new LlmUsageService(
				db.getRepository(MiLlmUsageDaily) as LlmUsageDailyRepository,
				{ llmUsageRetentionMonths: 0, llmUsageStartedAt: new Date() } as MiMeta,
				new IdService({ id: 'aid' } as Config),
			);
			const recordDate = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 10);
			const completedAt = new Date(`${recordDate}T12:00:00.000Z`);
			const usage = { input: 10, output: 20, thinking: 3, cached: 2, total: 30 };
			const model = `upsert-model-${'x'.repeat(499)}`;
			const input = {
				userId: user.id,
				purpose: 'text-transform' as const,
				model,
				completedAt,
				usage,
			};

			await service.record({ ...input, success: true });
			await service.record({ ...input, success: false });

			const row = await db.getRepository(MiLlmUsageDaily).findOneByOrFail({
				date: recordDate,
				userId: user.id,
				purpose: 'text-transform',
				model,
			});
			assert.strictEqual(row.model, model);
			assert.strictEqual(row.model.length, 512);
			assert.strictEqual(String(row.requests), '2');
			assert.strictEqual(String(row.successes), '1');
			assert.strictEqual(String(row.failures), '1');
			assert.strictEqual(String(row.inputTokens), '10');
			assert.strictEqual(String(row.inputTokenSamples), '1');
			assert.strictEqual(String(row.totalTokens), '30');
			assert.strictEqual(String(row.totalTokenSamples), '1');
		} finally {
			await db.destroy();
		}
	});

	test('保存期間外の行だけを清掃する', async () => {
		const db = await initTestDb(true);
		try {
			const repository = db.getRepository(MiLlmUsageDaily);
			const cleanupDate = new Date(Date.UTC(year, month - 3, 1)).toISOString().slice(0, 10);
			await repository.insert({
				id: 'llmusagetest00000000000002',
				date: cleanupDate,
				userId: user.id,
				purpose: 'other',
				model: 'cleanup-model',
				requests: '1',
				successes: '1',
				failures: '0',
				inputTokens: '0',
				inputTokenSamples: '0',
				outputTokens: '0',
				outputTokenSamples: '0',
				thinkingTokens: '0',
				thinkingTokenSamples: '0',
				cachedTokens: '0',
				cachedTokenSamples: '0',
				totalTokens: '0',
				totalTokenSamples: '0',
			});

			const updated = await api('admin/update-meta', { llmUsageRetentionMonths: 1 }, admin);
			assert.strictEqual(updated.status, 204, JSON.stringify(updated.body));

			const service = new LlmUsageService(
				repository as LlmUsageDailyRepository,
				{ llmUsageRetentionMonths: 1, llmUsageStartedAt: new Date() } as MiMeta,
				new IdService({ id: 'aid' } as Config),
			);
			await service.cleanup(new Date());

			assert.strictEqual(await repository.findOneBy({ id: 'llmusagetest00000000000002' }), null);
			assert.notStrictEqual(await repository.findOneBy({ id: 'llmusagetest00000000000001' }), null);
		} finally {
			await api('admin/update-meta', { llmUsageRetentionMonths: originalRetentionMonths }, admin);
			await db.destroy();
		}
	});

	test('保存期間延長の commit を待った清掃は延長後の設定を使う', async () => {
		const db = await initTestDb(true);
		const lockDb = await initTestDb(true);
		const queryRunner = lockDb.createQueryRunner();
		let cleanupPromise: Promise<void> | null = null;

		try {
			const repository = db.getRepository(MiLlmUsageDaily);
			const cleanupDate = new Date(Date.UTC(year, month - 3, 1)).toISOString().slice(0, 10);
			await repository.insert({
				id: 'llmusagetest00000000000003',
				date: cleanupDate,
				userId: user.id,
				purpose: 'other',
				model: 'cleanup-lock-model',
				requests: '1',
				successes: '1',
				failures: '0',
				inputTokens: '0',
				inputTokenSamples: '0',
				outputTokens: '0',
				outputTokenSamples: '0',
				thinkingTokens: '0',
				thinkingTokenSamples: '0',
				cachedTokens: '0',
				cachedTokenSamples: '0',
				totalTokens: '0',
				totalTokenSamples: '0',
			});

			const shortened = await api('admin/update-meta', { llmUsageRetentionMonths: 1 }, admin);
			assert.strictEqual(shortened.status, 204, JSON.stringify(shortened.body));

			await queryRunner.connect();
			await queryRunner.startTransaction();
			await queryRunner.query('SELECT pg_advisory_xact_lock(hashtext($1))', [llmUsageRetentionLockKey]);
			await queryRunner.query('UPDATE "meta" SET "llmUsageRetentionMonths" = 0');

			const service = new LlmUsageService(
				repository as LlmUsageDailyRepository,
				{ llmUsageRetentionMonths: 1, llmUsageStartedAt: new Date() } as MiMeta,
				new IdService({ id: 'aid' } as Config),
			);
			let cleanupSettled = false;
			cleanupPromise = service.cleanup(new Date()).then(() => {
				cleanupSettled = true;
			});
			await new Promise(resolve => setTimeout(resolve, 100));
			assert.strictEqual(cleanupSettled, false);

			await queryRunner.commitTransaction();
			await cleanupPromise;
			assert.notStrictEqual(await repository.findOneBy({ id: 'llmusagetest00000000000003' }), null);
		} finally {
			if (queryRunner.isTransactionActive) {
				await queryRunner.rollbackTransaction();
			}
			if (!queryRunner.isReleased) {
				await queryRunner.release();
			}
			if (cleanupPromise != null) {
				await cleanupPromise.catch(() => undefined);
			}
			await api('admin/update-meta', { llmUsageRetentionMonths: originalRetentionMonths }, admin);
			await db.destroy();
			await lockDb.destroy();
		}
	});

	test('ユーザー別集計を返し、非管理者には返さない', async () => {
		const res = await successfulApiCall({
			endpoint: 'admin/llm-usage/users',
			parameters: { year, month, sort: 'requests', limit: 10 },
			user: admin,
		});

		assert.strictEqual(res.hasMore, false);
		assert.strictEqual(res.items.length, 1);
		assert.strictEqual(res.items[0].userId, user.id);
		assert.strictEqual(res.items[0].user?.username, user.username);
		assert.strictEqual(res.items[0].counters.requests, '3');

		const forbidden = await api('admin/llm-usage/users', { year, month }, user);
		assert.strictEqual(forbidden.status, 403);
	});

	test('保存期間更新は期待値が一致するときだけ適用し、競合を検知する', async () => {
		const changedRetentionMonths = originalRetentionMonths === 0 ? 1 : originalRetentionMonths - 1;

		const updated = await api('admin/update-meta', {
			llmUsageRetentionMonths: changedRetentionMonths,
			expectedLlmUsageRetentionMonths: originalRetentionMonths,
			expectedLlmUsageStartedAt: originalStartedAt,
		}, admin);
		assert.strictEqual(updated.status, 204, JSON.stringify(updated.body));

		const meta = await successfulApiCall({ endpoint: 'admin/meta', parameters: {}, user: admin });
		assert.strictEqual(meta.llmUsageRetentionMonths, changedRetentionMonths);

		await failedApiCall({
			endpoint: 'admin/update-meta',
			parameters: {
				llmUsageRetentionMonths: originalRetentionMonths,
				expectedLlmUsageRetentionMonths: originalRetentionMonths,
				expectedLlmUsageStartedAt: originalStartedAt,
			},
			user: admin,
		}, {
			status: 400,
			code: 'CONFLICTING_LLM_USAGE_RETENTION',
			id: '8f08a41f-6c70-4d76-a3f9-33eb2f2b78d2',
		});
	});
});
