/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class UserServerBlock1796006224243 {
	name = 'UserServerBlock1796006224243';

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "user_profile" ADD "blockedInstances" jsonb NOT NULL DEFAULT '[]'`);
		await queryRunner.query(`COMMENT ON COLUMN "user_profile"."blockedInstances" IS 'List of instances blocked by the user.'`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "user_profile" DROP COLUMN "blockedInstances"`);
	}
}
