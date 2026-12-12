/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import { DI } from '@/di-symbols.js';
import Logger from '@/logger.js';
import { IdService } from '@/core/IdService.js';
import type { LlmUsageDailyRepository } from '@/models/_.js';
import { MiLlmUsageDaily } from '@/models/LlmUsageDaily.js';
import { MiMeta } from '@/models/Meta.js';

export const llmUsagePurposes = ['note-summary', 'note-translation', 'profile-summary', 'text-transform', 'tl-digest', 'post-review', 'notification-digest', 'other'] as const;
export type LlmUsagePurpose = typeof llmUsagePurposes[number];

export const llmUsageMetricKeys = ['input', 'output', 'thinking', 'cached', 'total'] as const;
export type LlmUsageMetricKey = typeof llmUsageMetricKeys[number];
export type LlmUsageTokens = Record<LlmUsageMetricKey, number | null>;

export type LlmUsageRecord = {
	userId: string;
	purpose: LlmUsagePurpose;
	model: string;
	success: boolean;
	usage: LlmUsageTokens;
	completedAt?: Date;
};

export type LlmUsageCounters = {
	requests: string;
	successes: string;
	failures: string;
	tokens: Record<LlmUsageMetricKey, {
		value: string | null;
		samples: string;
	}>;
};

const logger = new Logger('llm-usage');
export const llmUsageRetentionLockKey = 'llm_usage_retention';
const counterColumns = [
	'requests',
	'successes',
	'failures',
	...llmUsageMetricKeys.flatMap(metric => [`${metric}Tokens`, `${metric}TokenSamples`]),
] as const;

function usageDate(date: Date): string {
	return date.toISOString().slice(0, 10);
}

export function llmUsageMonthRange(year: number, month: number): { start: string; end: string } {
	return {
		start: new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10),
		end: new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10),
	};
}

export function llmUsageRetentionCutoff(now: Date, retentionMonths: number): string | null {
	if (retentionMonths === 0) return null;
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - retentionMonths + 1, 1)).toISOString().slice(0, 10);
}

function finiteTokenCount(value: unknown): number | null {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function objectValue(value: unknown, key: string): unknown {
	return value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;
}

function firstTokenCount(...values: unknown[]): number | null {
	for (const value of values) {
		const count = finiteTokenCount(value);
		if (count !== null) return count;
	}
	return null;
}

/**
 * OpenAI 互換 API の usage だけから集計用の整数を取り出す。
 * プロンプトや生成本文などの内容はここに渡さない。
 */
export function extractLlmUsageTokens(responseBody: unknown): LlmUsageTokens {
	const usage = objectValue(responseBody, 'usage');
	const promptDetails = objectValue(usage, 'prompt_tokens_details');
	const inputDetails = objectValue(usage, 'input_tokens_details');
	const completionDetails = objectValue(usage, 'completion_tokens_details');
	const outputDetails = objectValue(usage, 'output_tokens_details');

	return {
		input: firstTokenCount(objectValue(usage, 'prompt_tokens'), objectValue(usage, 'input_tokens')),
		output: firstTokenCount(objectValue(usage, 'completion_tokens'), objectValue(usage, 'output_tokens')),
		thinking: firstTokenCount(objectValue(completionDetails, 'reasoning_tokens'), objectValue(outputDetails, 'reasoning_tokens')),
		cached: firstTokenCount(objectValue(promptDetails, 'cached_tokens'), objectValue(inputDetails, 'cached_tokens')),
		total: firstTokenCount(objectValue(usage, 'total_tokens')),
	};
}

export function emptyLlmUsageTokens(): LlmUsageTokens {
	return {
		input: null,
		output: null,
		thinking: null,
		cached: null,
		total: null,
	};
}

function decimal(value: unknown): string {
	if (value == null) return '0';
	return typeof value === 'string' ? value : String(value);
}

@Injectable()
export class LlmUsageService {
	constructor(
		@Inject(DI.llmUsageDailyRepository)
		private llmUsageDailyRepository: LlmUsageDailyRepository,

		@Inject(DI.meta)
		private meta: MiMeta,

		private idService: IdService,
	) {}

	private addCounterSums<T extends ObjectLiteral>(query: SelectQueryBuilder<T>, replaceSelect = false): SelectQueryBuilder<T> {
		for (const [index, column] of counterColumns.entries()) {
			const expression = `COALESCE(SUM("usage"."${column}"), 0)::text`;
			if (replaceSelect && index === 0) {
				query.select(expression, column);
			} else {
				query.addSelect(expression, column);
			}
		}
		return query;
	}

	private monthQuery(year: number, month: number): SelectQueryBuilder<MiLlmUsageDaily> {
		const { start, end } = llmUsageMonthRange(year, month);
		return this.llmUsageDailyRepository.createQueryBuilder('usage')
			.where('"usage"."date" >= :start AND "usage"."date" < :end', { start, end });
	}

	private startedAtIso(): string {
		const startedAt = this.meta.llmUsageStartedAt as Date | string;
		return (startedAt instanceof Date ? startedAt : new Date(startedAt)).toISOString();
	}

	private counters(row: Record<string, unknown> | undefined): LlmUsageCounters {
		const source = row ?? {};
		return {
			requests: decimal(source.requests),
			successes: decimal(source.successes),
			failures: decimal(source.failures),
			tokens: Object.fromEntries(llmUsageMetricKeys.map(metric => {
				const samples = decimal(source[`${metric}TokenSamples`]);
				return [metric, {
					value: samples === '0' ? null : decimal(source[`${metric}Tokens`]),
					samples,
				}];
			})) as LlmUsageCounters['tokens'],
		};
	}

	public async readMonth(year: number, month: number) {
		const summary = this.counters(await this.addCounterSums(this.monthQuery(year, month), true).getRawOne());

		const uniqueUsersRow = await this.monthQuery(year, month)
			.select('COUNT(DISTINCT "usage"."userId")::text', 'count')
			.getRawOne();

		const daily = await this.addCounterSums(this.monthQuery(year, month)
			.select('to_char("usage"."date", \'YYYY-MM-DD\')', 'date'))
			.groupBy('"usage"."date"')
			.orderBy('"usage"."date"', 'ASC')
			.getRawMany();

		const byPurpose = await this.addCounterSums(this.monthQuery(year, month)
			.select('"usage"."purpose"', 'purpose'))
			.groupBy('"usage"."purpose"')
			.orderBy('"usage"."purpose"', 'ASC')
			.getRawMany();

		const byModel = await this.addCounterSums(this.monthQuery(year, month)
			.select('"usage"."model"', 'model'))
			.groupBy('"usage"."model"')
			.orderBy('"usage"."model"', 'ASC')
			.getRawMany();

		return {
			year,
			month,
			timezone: 'UTC' as const,
			startedAt: this.startedAtIso(),
			retentionMonths: this.meta.llmUsageRetentionMonths,
			summary,
			uniqueUsers: decimal(uniqueUsersRow?.count),
			daily: daily.map(row => ({
				date: decimal(row.date),
				counters: this.counters(row),
			})),
			byPurpose: byPurpose.map(row => ({
				purpose: decimal(row.purpose),
				counters: this.counters(row),
			})),
			byModel: byModel.map(row => ({
				model: decimal(row.model),
				counters: this.counters(row),
			})),
		};
	}

	public async readUsers(query: { year: number; month: number; sort: 'requests' | 'totalTokens'; offset: number; limit: number }) {
		const rowsQuery = this.monthQuery(query.year, query.month)
			.select('"usage"."userId"', 'userId')
			.groupBy('"usage"."userId"')
			.offset(query.offset)
			.limit(query.limit + 1);

		this.addCounterSums(rowsQuery);
		if (query.sort === 'requests') {
			rowsQuery.orderBy('SUM("usage"."requests")', 'DESC');
		} else {
			rowsQuery.orderBy('CASE WHEN SUM("usage"."totalTokenSamples") = 0 THEN NULL ELSE SUM("usage"."totalTokens") END', 'DESC', 'NULLS LAST');
		}
		rowsQuery.addOrderBy('"usage"."userId"', 'ASC');

		const rows = await rowsQuery.getRawMany();
		const items = rows.slice(0, query.limit).map(row => ({
			userId: decimal(row.userId),
			counters: this.counters(row),
		}));

		return {
			items,
			hasMore: rows.length > query.limit,
		};
	}

	/**
	 * 1 回の生成実行を日次集計へ加える。単一 SQL のためリクエスト間で加算を失わない。
	 */
	public async record(input: LlmUsageRecord): Promise<void> {
		const values: unknown[] = [
			this.idService.gen(),
			usageDate(input.completedAt ?? new Date()),
			input.userId,
			input.purpose,
			input.model,
			1,
			input.success ? 1 : 0,
			input.success ? 0 : 1,
		];

		for (const metric of llmUsageMetricKeys) {
			const value = input.success ? input.usage[metric] : null;
			values.push(value ?? 0, value == null ? 0 : 1);
		}

		const additions = counterColumns.map(column => `"${column}" = "llm_usage_daily"."${column}" + EXCLUDED."${column}"`).join(', ');
		const placeholders = values.map((_, index) => `$${index + 1}`).join(', ');

		await this.llmUsageDailyRepository.query(
			`INSERT INTO "llm_usage_daily" ("id", "date", "userId", "purpose", "model", ${counterColumns.map(column => `"${column}"`).join(', ')})
			VALUES (${placeholders})
			ON CONFLICT ("date", "userId", "purpose", "model") DO UPDATE SET ${additions}`,
			values,
		);
	}

	/**
	 * 統計の保存失敗で生成結果を変えないための非同期記録。
	 */
	public recordInBackground(input: LlmUsageRecord): void {
		void this.record(input).catch(error => {
			logger.warn(`failed to record LLM usage: ${error instanceof Error ? error.message : String(error)}`);
		});
	}

	public async cleanup(now = new Date()): Promise<void> {
		// 1 回の清掃で長時間ロックしないよう、最大 10,000 行を 500 行ずつ削除する。
		// 残りがあっても次回の定期清掃で続きが消える。
		for (let chunk = 0; chunk < 20; chunk++) {
			const hasMore = await this.llmUsageDailyRepository.manager.transaction(async transactionalEntityManager => {
				// 保存期間の更新と同じ advisory lock を取り、延長後の行を検索済みIDで消さないようにする。
				await transactionalEntityManager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [llmUsageRetentionLockKey]);

				const metas = await transactionalEntityManager.find(MiMeta, {
					order: { id: 'DESC' },
					take: 1,
				});
				const cutoff = llmUsageRetentionCutoff(now, metas[0]?.llmUsageRetentionMonths ?? this.meta.llmUsageRetentionMonths);
				if (cutoff == null) return false;

				const expired = await transactionalEntityManager.createQueryBuilder(MiLlmUsageDaily, 'usage')
					.select('"usage"."id"', 'id')
					.where('"usage"."date" < :cutoff', { cutoff })
					.orderBy('"usage"."date"', 'ASC')
					.addOrderBy('"usage"."id"', 'ASC')
					.limit(500)
					.getRawMany();
				if (expired.length === 0) return false;

				await transactionalEntityManager.createQueryBuilder()
					.delete()
					.from(MiLlmUsageDaily)
					.where('"id" IN (:...expiredIds)', { expiredIds: expired.map(row => row.id) })
					.andWhere('"date" < :cutoff', { cutoff })
					.execute();
				return expired.length === 500;
			});
			if (!hasMore) return;
		}
	}
}
