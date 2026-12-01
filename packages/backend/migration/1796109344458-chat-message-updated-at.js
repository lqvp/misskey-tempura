/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class ChatMessageUpdatedAt1796109344458 {
	name = 'ChatMessageUpdatedAt1796109344458';

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "chat_message" ADD "updatedAt" TIMESTAMP WITH TIME ZONE`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "chat_message" DROP COLUMN "updatedAt"`);
	}
}
