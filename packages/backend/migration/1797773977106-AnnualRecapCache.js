/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class AnnualRecapCache1797773977106 {
	name = 'AnnualRecapCache1797773977106';

	async up(queryRunner) {
		await queryRunner.query(`CREATE TABLE "annual_recap" ("id" character varying(32) NOT NULL, "userId" character varying(32) NOT NULL, "year" integer NOT NULL, "includeFollowers" boolean NOT NULL, "generatedAt" TIMESTAMP WITH TIME ZONE NOT NULL, "payload" jsonb NOT NULL, CONSTRAINT "UQ_annual_recap_dimensions" UNIQUE ("userId", "year", "includeFollowers"), CONSTRAINT "PK_60dd664d24c9b0a459f1cb76dcb" PRIMARY KEY ("id")); COMMENT ON COLUMN "annual_recap"."userId" IS 'The owner ID.'`);
		await queryRunner.query(`ALTER TABLE "annual_recap" ADD CONSTRAINT "FK_9a51c5958c9a20374bb9ba63a06" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "annual_recap" DROP CONSTRAINT "FK_9a51c5958c9a20374bb9ba63a06"`);
		await queryRunner.query(`DROP TABLE "annual_recap"`);
	}
}
