/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class RemoteUserRegisteredAt1796453466527 {
	name = 'RemoteUserRegisteredAt1796453466527'

	async up(queryRunner) {
		await queryRunner.query('ALTER TABLE "user" ADD "registeredAt" TIMESTAMP WITH TIME ZONE');
		await queryRunner.query('COMMENT ON COLUMN "user"."registeredAt" IS \'The registration date of the remote User reported by the remote server.\'');
	}

	async down(queryRunner) {
		await queryRunner.query('ALTER TABLE "user" DROP COLUMN "registeredAt"');
	}
}
