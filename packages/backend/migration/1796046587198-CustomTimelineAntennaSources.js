/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class CustomTimelineAntennaSources1796046587198 {
	name = 'CustomTimelineAntennaSources1796046587198';

	async up(queryRunner) {
		await queryRunner.query(`ALTER TYPE "antenna_src_enum" ADD VALUE IF NOT EXISTS 'local' AFTER 'users_blacklist'`);
		await queryRunner.query(`ALTER TYPE "antenna_src_enum" ADD VALUE IF NOT EXISTS 'social' AFTER 'local'`);
		await queryRunner.query(`ALTER TYPE "antenna_src_enum" ADD VALUE IF NOT EXISTS 'global' AFTER 'social'`);
		await queryRunner.query(`ALTER TYPE "antenna_src_enum" ADD VALUE IF NOT EXISTS 'relay' AFTER 'global'`);
		await queryRunner.query(`ALTER TABLE "antenna" ADD "relayId" character varying(32)`);
		await queryRunner.query(`CREATE INDEX "IDX_f47662f46543a4cac7466f7c83" ON "antenna" ("relayId")`);
		await queryRunner.query(`ALTER TABLE "antenna" ADD CONSTRAINT "FK_f47662f46543a4cac7466f7c832" FOREIGN KEY ("relayId") REFERENCES "relay"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "antenna" DROP CONSTRAINT "FK_f47662f46543a4cac7466f7c832"`);
		await queryRunner.query(`DROP INDEX "IDX_f47662f46543a4cac7466f7c83"`);
		await queryRunner.query(`ALTER TABLE "antenna" DROP COLUMN "relayId"`);
		await queryRunner.query(`UPDATE "antenna" SET "src" = 'all' WHERE "src" IN ('local', 'social', 'global', 'relay')`);
		await queryRunner.query(`ALTER TYPE "public"."antenna_src_enum" RENAME TO "antenna_src_enum_old"`);
		await queryRunner.query(`CREATE TYPE "public"."antenna_src_enum" AS ENUM('home', 'all', 'users', 'list', 'users_blacklist')`);
		await queryRunner.query(`ALTER TABLE "antenna" ALTER COLUMN "src" TYPE "public"."antenna_src_enum" USING "src"::"text"::"public"."antenna_src_enum"`);
		await queryRunner.query(`DROP TYPE "public"."antenna_src_enum_old"`);
	}
}
