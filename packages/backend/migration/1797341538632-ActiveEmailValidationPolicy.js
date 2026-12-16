/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class ActiveEmailValidationPolicy1797341538632 {
	name = 'ActiveEmailValidationPolicy1797341538632'

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" ADD "emailValidationPrivacyRelayAction" character varying(16) NOT NULL DEFAULT 'allow'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "emailValidationRoleAccountAction" character varying(16) NOT NULL DEFAULT 'logOnly'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "emailValidationDnsFailureAction" character varying(16) NOT NULL DEFAULT 'requireApproval'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "emailValidationSmtpCatchAllAction" character varying(16) NOT NULL DEFAULT 'requireApproval'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "emailValidationSmtpInconclusiveAction" character varying(16) NOT NULL DEFAULT 'allow'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "emailValidationAllowImplicitMx" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "emailValidationRequireSpfOrDmarc" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "emailValidationEnableSmtpProbe" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "emailValidationAllowlistDomains" character varying(253) array NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "user_pending" ADD "signupEmailValidationReasons" character varying(32) array NOT NULL DEFAULT '{}'`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "emailValidationEnableSmtpProbe"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "emailValidationRequireSpfOrDmarc"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "emailValidationAllowImplicitMx"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "emailValidationSmtpInconclusiveAction"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "emailValidationSmtpCatchAllAction"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "emailValidationDnsFailureAction"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "emailValidationRoleAccountAction"`);
		await queryRunner.query(`ALTER TABLE "user_pending" DROP COLUMN "signupEmailValidationReasons"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "emailValidationAllowlistDomains"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "emailValidationPrivacyRelayAction"`);
	}
}
