/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class RegistryRevisionCas1796601700647 {
	name = 'RegistryRevisionCas1796601700647'

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "registry_item" ADD "revision" integer NOT NULL DEFAULT 1`);
		await queryRunner.query(`COMMENT ON COLUMN "registry_item"."revision" IS 'The revision of the RegistryItem.'`);

		// registry_item has not had a uniqueness constraint, so duplicate rows may exist.
		// The old API only ever read or updated one arbitrary row per key. Keep the newest
		// row deterministically and remove rows that were already unreachable or ambiguous.
		await queryRunner.query(`
			DELETE FROM "registry_item" a
			USING "registry_item" b
			WHERE a."id" <> b."id"
				AND a."userId" = b."userId"
				AND a."key" = b."key"
				AND a."scope" = b."scope"
				AND ((a."domain" IS NULL AND b."domain" IS NULL) OR a."domain" = b."domain")
				AND (a."updatedAt" < b."updatedAt" OR (a."updatedAt" = b."updatedAt" AND a."id" < b."id"))
		`);

		await queryRunner.query(`CREATE UNIQUE INDEX "UQ_registry_item_user_scope_key_null_domain" ON "registry_item" ("key", "scope", "userId") WHERE "domain" IS NULL`);
		await queryRunner.query(`CREATE UNIQUE INDEX "UQ_registry_item_user_domain_scope_key" ON "registry_item" ("domain", "key", "scope", "userId") WHERE "domain" IS NOT NULL`);
	}

	async down(queryRunner) {
		await queryRunner.query(`DROP INDEX IF EXISTS "UQ_registry_item_user_domain_scope_key"`);
		await queryRunner.query(`DROP INDEX IF EXISTS "UQ_registry_item_user_scope_key_null_domain"`);
		await queryRunner.query(`COMMENT ON COLUMN "registry_item"."revision" IS NULL`);
		await queryRunner.query(`ALTER TABLE "registry_item" DROP COLUMN "revision"`);
	}
}
