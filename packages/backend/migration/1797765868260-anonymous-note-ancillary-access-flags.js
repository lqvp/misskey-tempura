/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class AnonymousNoteAncillaryAccessFlags1797765868260 {
	name = 'AnonymousNoteAncillaryAccessFlags1797765868260'

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousNoteConversation" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousNoteClips" boolean NOT NULL DEFAULT false`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousNoteClips"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousNoteConversation"`);
	}
}
