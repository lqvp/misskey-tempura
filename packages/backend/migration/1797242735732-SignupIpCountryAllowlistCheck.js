/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class SignupIpCountryAllowlistCheck1797242735732 {
	name = 'SignupIpCountryAllowlistCheck1797242735732'

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" ADD CONSTRAINT "chk_signup_ip_country_allowlist_not_empty" CHECK ((((NOT "enableSignupIpRestriction") OR (("signupIpCountryMode")::text <> 'allowlist'::text) OR (cardinality("signupIpCountries") > 0))))`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" DROP CONSTRAINT "chk_signup_ip_country_allowlist_not_empty"`);
	}
}
