/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class SignupIpCountryAction1797239132325 {
	name = 'SignupIpCountryAction1797239132325'

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" ADD "signupIpCountryAction" character varying(16) NOT NULL DEFAULT 'block'`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "signupIpCountryAction"`);
	}
}
