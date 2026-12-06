/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class CapCaptcha1796454724150 {
	name = 'CapCaptcha1796454724150'

	async up(queryRunner) {
		await queryRunner.query('ALTER TABLE "meta" ADD "enableCap" boolean NOT NULL DEFAULT false');
		await queryRunner.query('ALTER TABLE "meta" ADD "capSiteKey" character varying(1024)');
		await queryRunner.query('ALTER TABLE "meta" ADD "capSecretKey" character varying(1024)');
		await queryRunner.query('ALTER TABLE "meta" ADD "capInstanceUrl" character varying(1024)');
	}

	async down(queryRunner) {
		await queryRunner.query('ALTER TABLE "meta" DROP COLUMN "capInstanceUrl"');
		await queryRunner.query('ALTER TABLE "meta" DROP COLUMN "capSecretKey"');
		await queryRunner.query('ALTER TABLE "meta" DROP COLUMN "capSiteKey"');
		await queryRunner.query('ALTER TABLE "meta" DROP COLUMN "enableCap"');
	}
}
