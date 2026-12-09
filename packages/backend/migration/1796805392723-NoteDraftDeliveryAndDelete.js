/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class NoteDraftDeliveryAndDelete1796805392723 {
	name = 'NoteDraftDeliveryAndDelete1796805392723'

	async up(queryRunner) {
		await queryRunner.query('ALTER TABLE "note_draft" ADD "deliveryTargets" jsonb DEFAULT \'{}\'');
		await queryRunner.query('ALTER TABLE "note_draft" ADD "deleteAt" TIMESTAMP WITH TIME ZONE');
		await queryRunner.query('ALTER TABLE "note_draft" ADD "deleteAfter" bigint');
		await queryRunner.query('ALTER TABLE "note_draft" ADD "isScheduledForPrivate" boolean NOT NULL DEFAULT false');
		await queryRunner.query('COMMENT ON COLUMN "note_draft"."isScheduledForPrivate" IS \'When true, the note will be made private instead of deleted at deleteAt.\'');
	}

	async down(queryRunner) {
		await queryRunner.query('ALTER TABLE "note_draft" DROP COLUMN "isScheduledForPrivate"');
		await queryRunner.query('ALTER TABLE "note_draft" DROP COLUMN "deleteAfter"');
		await queryRunner.query('ALTER TABLE "note_draft" DROP COLUMN "deleteAt"');
		await queryRunner.query('ALTER TABLE "note_draft" DROP COLUMN "deliveryTargets"');
	}
}
