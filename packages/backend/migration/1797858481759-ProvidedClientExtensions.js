/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class ProvidedClientExtensions1797858481759 {
	name = 'ProvidedClientExtensions1797858481759'

	async up(queryRunner) {
		await queryRunner.query('ALTER TABLE "meta" ADD "providedClientExtensions" jsonb NOT NULL DEFAULT \'[]\'::jsonb');
	}

	async down(queryRunner) {
		await queryRunner.query('ALTER TABLE "meta" DROP COLUMN "providedClientExtensions"');
	}
}
