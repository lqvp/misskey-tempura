/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class InviteRoleAssignment1796460575763 {
	name = 'InviteRoleAssignment1796460575763'

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "registration_ticket" ADD "roleIds" character varying(128) array NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "fixedInviteCodeRoleIds" character varying(128) array NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "user_pending" ADD "roleIds" character varying(128) array NOT NULL DEFAULT '{}'`);
		await queryRunner.query(`ALTER TABLE "user_profile" ADD "pendingApprovalRoleIds" character varying(128) array NOT NULL DEFAULT '{}'`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "fixedInviteCodeRoleIds"`);
		await queryRunner.query(`ALTER TABLE "registration_ticket" DROP COLUMN "roleIds"`);
		await queryRunner.query(`ALTER TABLE "user_pending" DROP COLUMN "roleIds"`);
		await queryRunner.query(`ALTER TABLE "user_profile" DROP COLUMN "pendingApprovalRoleIds"`);
	}
}
