/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class LlmJobs1796704290210 {
	name = 'LlmJobs1796704290210';

	async up(queryRunner) {
		await queryRunner.query(`CREATE TABLE "llm_job" (
			"id" character varying(32) NOT NULL,
			"userId" character varying(32) NOT NULL,
			"purpose" character varying(64) NOT NULL,
			"status" character varying(32) NOT NULL,
			"inputText" text,
			"prompt" text,
			"fileUris" jsonb,
			"result" jsonb,
			"errorCode" character varying(128),
			"errorMessage" text,
			"upstreamOutcome" character varying(32),
			"model" character varying(512),
			"expectedDestinationId" character varying(64),
			"cancelRequested" boolean NOT NULL DEFAULT false,
			"createdAt" timestamp with time zone NOT NULL,
			"updatedAt" timestamp with time zone NOT NULL,
			"startedAt" timestamp with time zone,
			"finishedAt" timestamp with time zone,
			"expiresAt" timestamp with time zone NOT NULL,
			CONSTRAINT "PK_llm_job" PRIMARY KEY ("id"),
			CONSTRAINT "FK_73153b6a8ef957855d25c6906c1" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION
		)`);
		await queryRunner.query(`CREATE INDEX "IDX_LLM_JOB_USER_ID" ON "llm_job" ("userId")`);
		await queryRunner.query(`CREATE INDEX "IDX_LLM_JOB_STATUS" ON "llm_job" ("status")`);
		await queryRunner.query(`CREATE INDEX "IDX_LLM_JOB_EXPIRES_AT" ON "llm_job" ("expiresAt")`);
	}

	async down(queryRunner) {
		await queryRunner.query(`DROP INDEX "IDX_LLM_JOB_EXPIRES_AT"`);
		await queryRunner.query(`DROP INDEX "IDX_LLM_JOB_STATUS"`);
		await queryRunner.query(`DROP INDEX "IDX_LLM_JOB_USER_ID"`);
		await queryRunner.query(`DROP TABLE "llm_job"`);
	}
}
