/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class AnonymousRoleShowAccessFlag1797765868261 {
	name = 'AnonymousRoleShowAccessFlag1797765868261'

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" ADD "allowAnonymousRoleShow" boolean NOT NULL DEFAULT false`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "allowAnonymousRoleShow"`);
	}
}
