/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class RemoteAvatarDecorationMetadata1796780006049 {
	name = 'RemoteAvatarDecorationMetadata1796780006049'

	async up(queryRunner) {
		await queryRunner.query('ALTER TABLE "avatar_decoration" ADD "host" character varying(256)');
		await queryRunner.query('ALTER TABLE "avatar_decoration" ADD "isRemoteMetadataPending" boolean NOT NULL DEFAULT false');
		await queryRunner.query(`UPDATE "avatar_decoration"
			SET "host" = split_part("name", '_', 2), "isRemoteMetadataPending" = true
			WHERE "name" ~ '^import_[^_]+_'
			AND split_part("name", '_', 2) <> ''
			AND split_part("name", '_', 3) <> ''`);
	}

	async down(queryRunner) {
		await queryRunner.query('ALTER TABLE "avatar_decoration" DROP COLUMN "isRemoteMetadataPending"');
		await queryRunner.query('ALTER TABLE "avatar_decoration" DROP COLUMN "host"');
	}
}
