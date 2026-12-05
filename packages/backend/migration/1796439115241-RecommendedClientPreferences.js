/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class RecommendedClientPreferences1796439115241 {
	name = 'RecommendedClientPreferences1796439115241'

	async up(queryRunner) {
		await queryRunner.query('ALTER TABLE "meta" ADD "recommendedClientPreferences" jsonb NOT NULL DEFAULT \'[]\'::jsonb');
	}

	async down(queryRunner) {
		await queryRunner.query('ALTER TABLE "meta" DROP COLUMN "recommendedClientPreferences"');
	}
}
