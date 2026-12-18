/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class PersistNotificationsToDb1797497317668 {
    name = 'PersistNotificationsToDb1797497317668'

    async up(queryRunner) {
        await queryRunner.query(`ALTER TABLE "meta" ADD "persistNotificationsToDb" boolean NOT NULL DEFAULT false`);
        await queryRunner.query(`COMMENT ON COLUMN "meta"."persistNotificationsToDb" IS 'Whether to persist notifications to the database in addition to Redis streams.'`);
        await queryRunner.query(`CREATE TABLE "notification" ("id" character varying(32) NOT NULL, "notifieeId" character varying(32) NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL, "type" character varying(128) NOT NULL, "data" jsonb NOT NULL, CONSTRAINT "PK_notification" PRIMARY KEY ("id"))`);
        await queryRunner.query(`COMMENT ON COLUMN "notification"."notifieeId" IS 'The recipient user ID of the notification.'`);
        await queryRunner.query(`COMMENT ON COLUMN "notification"."createdAt" IS 'The created date of the notification.'`);
        await queryRunner.query(`COMMENT ON COLUMN "notification"."type" IS 'The type of the notification.'`);
        await queryRunner.query(`CREATE INDEX "IDX_notification_notifieeId_id" ON "notification" ("notifieeId", "id") `);
        await queryRunner.query(`ALTER TABLE "notification" ADD CONSTRAINT "FK_3c601b70a1066d2c8b517094cb9" FOREIGN KEY ("notifieeId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    async down(queryRunner) {
        await queryRunner.query(`ALTER TABLE "notification" DROP CONSTRAINT "FK_3c601b70a1066d2c8b517094cb9"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_notification_notifieeId_id"`);
        await queryRunner.query(`DROP TABLE "notification"`);
        await queryRunner.query(`COMMENT ON COLUMN "meta"."persistNotificationsToDb" IS 'Whether to persist notifications to the database in addition to Redis streams.'`);
        await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "persistNotificationsToDb"`);
    }
}
