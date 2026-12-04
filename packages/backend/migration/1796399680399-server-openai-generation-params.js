/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class ServerOpenAiGenerationParams1796399680399 {
	name = 'ServerOpenAiGenerationParams1796399680399';

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" ADD "serverOpenAITemperature" double precision`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "serverOpenAIMaxTokens" integer`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "serverOpenAITopP" double precision`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "serverOpenAIReasoningEffort" character varying(64)`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "serverOpenAIExtraParams" character varying(8192)`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "serverOpenAIExtraParams"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "serverOpenAIReasoningEffort"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "serverOpenAITopP"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "serverOpenAIMaxTokens"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "serverOpenAITemperature"`);
	}
}
