/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class AnonymousContentAccessFlags1797761636864 {
	name = 'AnonymousContentAccessFlags1797761636864'

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousHashtagSearch" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousHashtagShow" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousHashtagTrend" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousHashtagUsers" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousHashtagList" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousPagesShow" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousPagesFeatured" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousClipsShow" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousClipsNotes" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousChannelsShow" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousChannelsSearch" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousChannelsFeatured" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousFlashShow" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousFlashSearch" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousGalleryPostsShow" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousUserListsShow" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousUserListMemberships" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousFrequentlyRepliedUsers" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousReversiGames" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousReversiShowGame" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousBubbleGameRanking" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousRoleUsers" boolean NOT NULL DEFAULT false`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousRoleUsers"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousBubbleGameRanking"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousReversiShowGame"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousReversiGames"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousFrequentlyRepliedUsers"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousUserListMemberships"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousUserListsShow"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousGalleryPostsShow"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousFlashSearch"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousFlashShow"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousChannelsFeatured"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousChannelsSearch"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousChannelsShow"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousClipsNotes"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousClipsShow"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousPagesFeatured"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousPagesShow"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousHashtagList"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousHashtagUsers"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousHashtagTrend"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousHashtagShow"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousHashtagSearch"`);
	}
}
