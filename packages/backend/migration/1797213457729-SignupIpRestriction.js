/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class SignupIpRestriction1797213457729 {
	name = 'SignupIpRestriction1797213457729'

	async up(queryRunner) {
		await queryRunner.query(`CREATE TABLE "signup_ip_log" ("id" character varying(32) NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL, "ip" character varying(128) NOT NULL, "ipPrefixHash" character varying(64), "country" character varying(2), "asn" integer, "reasons" character varying(32) array NOT NULL DEFAULT '{}', "decision" character varying(16) NOT NULL, "inviteBypassed" boolean NOT NULL DEFAULT false, "userId" character varying(32), CONSTRAINT "PK_signup_ip_log_id" PRIMARY KEY ("id"))`);
		await queryRunner.query(`CREATE INDEX "IDX_signup_ip_log_createdAt" ON "signup_ip_log" ("createdAt") `);
		await queryRunner.query(`CREATE INDEX "IDX_signup_ip_log_ipPrefixHash" ON "signup_ip_log" ("ipPrefixHash") `);
		await queryRunner.query(`CREATE INDEX "IDX_signup_ip_log_decision" ON "signup_ip_log" ("decision") `);
		await queryRunner.query(`CREATE INDEX "IDX_signup_ip_log_userId" ON "signup_ip_log" ("userId") `);
		await queryRunner.query(`ALTER TABLE "signup_ip_log" ADD CONSTRAINT "FK_2e2afe2765d530977c9b5b3b7c5" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

		await queryRunner.query(`ALTER TABLE "user_pending" ADD "forceApproval" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "user_pending" ADD "signupIpLogId" character varying(32)`);
		await queryRunner.query(`ALTER TABLE "user_pending" ADD "signupInviteKind" character varying(32)`);
		await queryRunner.query(`ALTER TABLE "user" ADD "forcedSignupApproval" boolean NOT NULL DEFAULT false`);

		await queryRunner.query(`ALTER TABLE "meta" ADD "enableSignupIpRestriction" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "signupIpCountryMode" character varying(16) NOT NULL DEFAULT 'disabled'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "signupIpCountries" character varying(2) array NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "signupIpUnknownCountryAction" character varying(16) NOT NULL DEFAULT 'requireApproval'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "signupIpUntrustedIpAction" character varying(16) NOT NULL DEFAULT 'logOnly'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "signupIpDataFailureMode" character varying(16) NOT NULL DEFAULT 'open'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "signupIpTorAction" character varying(16) NOT NULL DEFAULT 'block'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "signupIpSpamhausDropAction" character varying(16) NOT NULL DEFAULT 'block'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "signupIpVpnAction" character varying(16) NOT NULL DEFAULT 'requireApproval'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "signupIpDatacenterAction" character varying(16) NOT NULL DEFAULT 'requireApproval'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "signupIpIcloudRelayAction" character varying(16) NOT NULL DEFAULT 'allow'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "signupIpInviteBypassMode" character varying(32) NOT NULL DEFAULT 'bypassGeoAndVpn'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "signupIpInviteBypassTargets" character varying(32) array NOT NULL DEFAULT '{ticket}'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "signupIpAllowlistCidrs" character varying(64) array NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "signupIpAllowlistAsns" integer array NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "signupIpLogRetentionDays" integer NOT NULL DEFAULT '30'`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "signupIpLogRetentionDays"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "signupIpAllowlistAsns"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "signupIpAllowlistCidrs"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "signupIpInviteBypassTargets"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "signupIpInviteBypassMode"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "signupIpIcloudRelayAction"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "signupIpDatacenterAction"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "signupIpVpnAction"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "signupIpSpamhausDropAction"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "signupIpTorAction"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "signupIpDataFailureMode"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "signupIpUntrustedIpAction"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "signupIpUnknownCountryAction"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "signupIpCountries"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "signupIpCountryMode"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "enableSignupIpRestriction"`);

		await queryRunner.query(`ALTER TABLE "user" DROP COLUMN "forcedSignupApproval"`);
		await queryRunner.query(`ALTER TABLE "user_pending" DROP COLUMN "signupInviteKind"`);
		await queryRunner.query(`ALTER TABLE "user_pending" DROP COLUMN "signupIpLogId"`);
		await queryRunner.query(`ALTER TABLE "user_pending" DROP COLUMN "forceApproval"`);

		await queryRunner.query(`ALTER TABLE "signup_ip_log" DROP CONSTRAINT "FK_2e2afe2765d530977c9b5b3b7c5"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_signup_ip_log_userId"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_signup_ip_log_decision"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_signup_ip_log_ipPrefixHash"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_signup_ip_log_createdAt"`);
		await queryRunner.query(`DROP TABLE "signup_ip_log"`);
	}
}
