/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class NotificationFlushBoundary1797651276130 {
	name = 'NotificationFlushBoundary1797651276130'

	async up(queryRunner) {
		await queryRunner.query(`CREATE TABLE "notification_flush" ("userId" character varying(32) NOT NULL, "flushedAt" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "PK_notification_flush" PRIMARY KEY ("userId"))`);
		await queryRunner.query(`COMMENT ON COLUMN "notification_flush"."userId" IS 'The user ID whose notifications were flushed.'`);
		await queryRunner.query(`COMMENT ON COLUMN "notification_flush"."flushedAt" IS 'The time when all notifications for the user were flushed.'`);
		await queryRunner.query(`ALTER TABLE "notification_flush" ADD CONSTRAINT "FK_aafd679e4e7db94d6b346b90b98" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "notification_flush" DROP CONSTRAINT "FK_aafd679e4e7db94d6b346b90b98"`);
		await queryRunner.query(`DROP TABLE "notification_flush"`);
	}
}
