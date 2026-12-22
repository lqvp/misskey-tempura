/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const isConcurrentIndexMigrationEnabled = process.env.MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY === '1';

export class DriveFileExpiredRemoteCacheIndex1797763153014 {
	name = 'DriveFileExpiredRemoteCacheIndex1797763153014';
	transaction = isConcurrentIndexMigrationEnabled ? false : undefined;

	async up(queryRunner) {
		if (isConcurrentIndexMigrationEnabled) {
			const hasValidIndex = await queryRunner.query(`SELECT indisvalid FROM pg_index INNER JOIN pg_class ON pg_index.indexrelid = pg_class.oid WHERE pg_class.relname = 'IDX_DRIVE_FILE_EXPIRED_REMOTE_CACHE'`);
			if (hasValidIndex.length === 0 || hasValidIndex[0].indisvalid !== true) {
				await queryRunner.query(`DROP INDEX IF EXISTS "IDX_DRIVE_FILE_EXPIRED_REMOTE_CACHE"`);
				await queryRunner.query(`CREATE INDEX CONCURRENTLY "IDX_DRIVE_FILE_EXPIRED_REMOTE_CACHE" ON "drive_file" ("cachedAt", "id") WHERE "userHost" IS NOT NULL AND "isLink" = false`);
			}
		} else {
			await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_DRIVE_FILE_EXPIRED_REMOTE_CACHE" ON "drive_file" ("cachedAt", "id") WHERE "userHost" IS NOT NULL AND "isLink" = false`);
		}
		// 既存の cachedAt インデックスは残す。削除すると rollback で再構築が必要になり、
		// migration:revert が開始するトランザクション内では CONCURRENTLY を使えないため。
	}

	async down(queryRunner) {
		await queryRunner.query(`DROP INDEX IF EXISTS "IDX_DRIVE_FILE_EXPIRED_REMOTE_CACHE"`);
	}
}
