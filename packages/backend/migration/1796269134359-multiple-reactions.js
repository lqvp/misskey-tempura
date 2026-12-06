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
		// 重複行を削除しつつ、削除した行の分だけ件数を減算する。
		// 残った行から全件再構築すると reactions buffering の未反映差分を先取りしてしまい、
		// 後続の bake が同じ差分を再適用して二重計上になる (減算なら bake と可換なのでずれない)。
		// なお削除した行に未反映のバッファ差分が残っている場合は SQL からは補正できないため、
		// buffering 有効時のロールバックは bake 完了 (またはバッファ flush) 後に行うこと。
		await queryRunner.query(`
			WITH deleted AS (
				DELETE FROM "note_reaction" a USING "note_reaction" b
				WHERE a."userId" = b."userId" AND a."noteId" = b."noteId" AND a."id" < b."id"
				RETURNING a."noteId", a."reaction"
			),
			per_note AS (
				SELECT "noteId", jsonb_object_agg("reaction", cnt) AS decs
				FROM (
					SELECT "noteId", "reaction", COUNT(*)::int AS cnt
					FROM deleted
					GROUP BY "noteId", "reaction"
				) reaction_counts
				GROUP BY "noteId"
			)
			UPDATE "note" n
			SET "reactions" = COALESCE((
				SELECT jsonb_object_agg(key, GREATEST(value::int - COALESCE((pn.decs ->> key)::int, 0), 0))
				FROM jsonb_each_text(n."reactions") AS e(key, value)
			), '{}'::jsonb)
			FROM per_note pn
			WHERE n.id = pn."noteId"
		`);
		await queryRunner.query(`
			UPDATE "note" n
			SET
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
