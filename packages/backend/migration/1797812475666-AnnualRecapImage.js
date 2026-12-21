/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class AnnualRecapImage1797812475666 {
	name = 'AnnualRecapImage1797812475666';

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "annual_recap" ADD "imageFileId" character varying(32), ADD "imageGeneratedAt" TIMESTAMP WITH TIME ZONE, ADD "imageStatsGeneratedAt" TIMESTAMP WITH TIME ZONE, ADD "imageStatsHash" character varying(64), ADD "imageTimeZone" character varying(64)`);
		await queryRunner.query(`ALTER TABLE "annual_recap" ADD CONSTRAINT "FK_8a1a9fd93a28dfe2ed3fc1b5bd2" FOREIGN KEY ("imageFileId") REFERENCES "drive_file"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "annual_recap" DROP CONSTRAINT "FK_8a1a9fd93a28dfe2ed3fc1b5bd2"`);
		await queryRunner.query(`ALTER TABLE "annual_recap" DROP COLUMN "imageTimeZone", DROP COLUMN "imageStatsHash", DROP COLUMN "imageStatsGeneratedAt", DROP COLUMN "imageGeneratedAt", DROP COLUMN "imageFileId"`);
	}
}
