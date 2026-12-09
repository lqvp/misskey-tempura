/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class AvatarDecorationIsRemote1796785224649 {
	name = 'AvatarDecorationIsRemote1796785224649'

	async up(queryRunner) {
		await queryRunner.query('ALTER TABLE "avatar_decoration" ADD "isRemote" boolean NOT NULL DEFAULT false');
		await queryRunner.query(`UPDATE "avatar_decoration"
			SET "isRemote" = true
			WHERE "host" IS NOT NULL OR "name" ~ '^import_'`);
	}

	async down(queryRunner) {
		await queryRunner.query('ALTER TABLE "avatar_decoration" DROP COLUMN "isRemote"');
	}
}
