/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class LlmUsage1796030274662 {
	name = 'LlmUsage1796030274662';

	async up(queryRunner) {
		await queryRunner.query(`CREATE TABLE "llm_usage_daily" (
			"id" character varying(32) NOT NULL,
			"date" date NOT NULL,
			"userId" character varying(32) NOT NULL,
			"purpose" character varying(64) NOT NULL,
			"model" character varying(256) NOT NULL,
			"requests" bigint NOT NULL DEFAULT 0,
			"successes" bigint NOT NULL DEFAULT 0,
			"failures" bigint NOT NULL DEFAULT 0,
			"inputTokens" bigint NOT NULL DEFAULT 0,
			"inputTokenSamples" bigint NOT NULL DEFAULT 0,
			"outputTokens" bigint NOT NULL DEFAULT 0,
			"outputTokenSamples" bigint NOT NULL DEFAULT 0,
			"thinkingTokens" bigint NOT NULL DEFAULT 0,
			"thinkingTokenSamples" bigint NOT NULL DEFAULT 0,
			"cachedTokens" bigint NOT NULL DEFAULT 0,
			"cachedTokenSamples" bigint NOT NULL DEFAULT 0,
			"totalTokens" bigint NOT NULL DEFAULT 0,
			"totalTokenSamples" bigint NOT NULL DEFAULT 0,
			CONSTRAINT "PK_llm_usage_daily" PRIMARY KEY ("id")
		)`);
		await queryRunner.query(`ALTER TABLE "llm_usage_daily" ADD CONSTRAINT "UQ_llm_usage_daily_dimensions" UNIQUE ("date", "userId", "purpose", "model")`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "llmUsageRetentionMonths" integer NOT NULL DEFAULT 12`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "llmUsageStartedAt" timestamp with time zone NOT NULL DEFAULT now()`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "llmUsageStartedAt"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "llmUsageRetentionMonths"`);
		await queryRunner.query(`DROP TABLE "llm_usage_daily"`);
	}
}
