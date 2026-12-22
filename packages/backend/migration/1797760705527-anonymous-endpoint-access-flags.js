/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class AnonymousEndpointAccessFlags1797760705527 {
	name = 'AnonymousEndpointAccessFlags1797760705527'

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousNotes" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousGlobalTimeline" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousUserNotes" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousNoteSearch" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousNoteSearchByTag" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousUserShow" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousUserSearch" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousUserSearchByUsernameAndHost" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousPinnedUsers" boolean NOT NULL DEFAULT false`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousPinnedUsers"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousUserSearchByUsernameAndHost"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousUserSearch"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousUserShow"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousNoteSearchByTag"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousNoteSearch"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousUserNotes"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousGlobalTimeline"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousNotes"`);
	}
}
