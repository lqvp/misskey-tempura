/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class MultipleReactions1796269134359 {
	name = 'MultipleReactions1796269134359';

	async up(queryRunner) {
		await queryRunner.query('DROP INDEX "public"."IDX_ad0c221b25672daf2df320a817"');
		await queryRunner.query('CREATE UNIQUE INDEX "IDX_a7751b74317122d11575bff31c" ON "note_reaction" ("userId", "noteId", "reaction") ');
		await queryRunner.query('CREATE INDEX "IDX_ad0c221b25672daf2df320a817" ON "note_reaction" ("userId", "noteId") ');
	}

	async down(queryRunner) {
		await queryRunner.query('DROP INDEX "public"."IDX_a7751b74317122d11575bff31c"');
		await queryRunner.query('DELETE FROM "note_reaction" a USING "note_reaction" b WHERE a."userId" = b."userId" AND a."noteId" = b."noteId" AND a."id" < b."id"');
		await queryRunner.query(`
			UPDATE "note" n
			SET
				"reactions" = COALESCE((
					SELECT jsonb_object_agg("reaction", "count")
					FROM (
						SELECT "reaction", COUNT(*)::int AS "count"
						FROM "note_reaction" nr
						WHERE nr."noteId" = n.id
						GROUP BY "reaction"
					) reaction_counts
				), '{}'::jsonb),
				"reactionAndUserPairCache" = COALESCE((
					SELECT array_agg("pair" ORDER BY "id")::varchar[]
					FROM (
						SELECT "id", "userId" || '/' || "reaction" AS "pair"
						FROM "note_reaction" nr
						WHERE nr."noteId" = n.id
						ORDER BY "id" ASC
						LIMIT 16
					) reaction_pairs
				), '{}'::varchar[])
			WHERE EXISTS (
				SELECT 1 FROM "note_reaction" nr WHERE nr."noteId" = n.id
			)
		`);
		await queryRunner.query('DROP INDEX "public"."IDX_ad0c221b25672daf2df320a817"');
		await queryRunner.query('CREATE UNIQUE INDEX "IDX_ad0c221b25672daf2df320a817" ON "note_reaction" ("userId", "noteId") ');
	}
}
