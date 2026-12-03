/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class MultipleReactionsCapability1796274150840 {
	name = 'MultipleReactionsCapability1796274150840';

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "instance" ADD "supportsMultipleReactions" boolean NOT NULL DEFAULT false`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "instance" DROP COLUMN "supportsMultipleReactions"`);
	}
}
