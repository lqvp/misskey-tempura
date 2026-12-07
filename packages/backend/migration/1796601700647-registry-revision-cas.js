/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const LOCAL_ONLY_PREFERENCE_KEYS = ['accounts', 'openaiToken'];
const LEGACY_SYNC_SCOPE = 'client.preferences.sync';
const LEGACY_BACKUP_SCOPE = 'client.preferences.backups';
const V2_BACKUP_SCOPE = 'client.preferences.v2.backups';

function cloneJson(value) {
	return value == null ? value : JSON.parse(JSON.stringify(value));
}

function canonicalScope(scope) {
	if (Array.isArray(scope)) return scope.join('.');
	if (typeof scope !== 'string') return null;
	return scope.replace(/^\{|\}$/g, '').split(',').join('.');
}

function isLegacySyncScope(scope) {
	return canonicalScope(scope) === LEGACY_SYNC_SCOPE;
}

function isPreferenceBackupScope(scope) {
	const canonical = canonicalScope(scope);
	return canonical === LEGACY_BACKUP_SCOPE || canonical === V2_BACKUP_SCOPE;
}

function scrubLocalOnlyBackupValue(key, scope, value) {
	if (isLegacySyncScope(scope) && LOCAL_ONLY_PREFERENCE_KEYS.some(localKey => key === `default:${localKey}`)) {
		return { value: null, changed: value !== null };
	}

	if (!isPreferenceBackupScope(scope)) return { value, changed: false };

	const copy = cloneJson(value);
	let changed = false;

	if (copy?.preferences != null && typeof copy.preferences === 'object') {
		for (const localKey of LOCAL_ONLY_PREFERENCE_KEYS) {
			if (!(localKey in copy.preferences)) continue;
			delete copy.preferences[localKey];
			changed = true;
		}
	}

	if (copy?.document?.baseValues != null && typeof copy.document.baseValues === 'object') {
		for (const localKey of LOCAL_ONLY_PREFERENCE_KEYS) {
			if (!(localKey in copy.document.baseValues)) continue;
			delete copy.document.baseValues[localKey];
			changed = true;
		}
	}

	if (Array.isArray(copy?.documents)) {
		for (const overlay of copy.documents) {
			if (overlay?.values == null || typeof overlay.values !== 'object') continue;
			for (const localKey of LOCAL_ONLY_PREFERENCE_KEYS) {
				if (!(localKey in overlay.values)) continue;
				delete overlay.values[localKey];
				changed = true;
			}
		}
	}

	return { value: copy, changed };
}

export class RegistryRevisionCas1796601700647 {
	name = 'RegistryRevisionCas1796601700647'

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "registry_item" ADD "revision" integer NOT NULL DEFAULT 1`);
		await queryRunner.query(`COMMENT ON COLUMN "registry_item"."revision" IS 'The revision of the RegistryItem.'`);
		await queryRunner.query(`ALTER TABLE "registry_item" ADD "deletedAt" timestamp with time zone`);
		await queryRunner.query(`COMMENT ON COLUMN "registry_item"."deletedAt" IS 'The deleted date of the RegistryItem.'`);
		await queryRunner.query(`ALTER TABLE "registry_item" ADD "keyHash" character varying(64)`);
		await queryRunner.query(`ALTER TABLE "registry_item" ADD "scopeHash" character varying(64)`);
		await queryRunner.query(`ALTER TABLE "registry_item" ADD "domainHash" character varying(64)`);
		await queryRunner.query(`COMMENT ON COLUMN "registry_item"."keyHash" IS 'The SHA-256 hash of the key.'`);
		await queryRunner.query(`COMMENT ON COLUMN "registry_item"."scopeHash" IS 'The SHA-256 hash of the canonical scope.'`);
		await queryRunner.query(`COMMENT ON COLUMN "registry_item"."domainHash" IS 'The SHA-256 hash of the domain.'`);

		// Scope is a varchar array and PostgreSQL's array output cannot be used in an
		// immutable index expression. Store hashes as data instead: key/domain are UTF-8
		// bytes, while scope uses the same JSON array serialization as the backend.
		// Escape backslashes before casting to bytea because bytea input interprets them.
		await queryRunner.query(`
			UPDATE "registry_item" AS item
			SET "keyHash" = encode(sha256(replace(item."key", chr(92), chr(92) || chr(92))::bytea), 'hex'),
				"scopeHash" = encode(sha256(replace((
					SELECT COALESCE('[' || string_agg(to_jsonb(u.element)::text, ',' ORDER BY u.ord) || ']', '[]')
					FROM unnest(item."scope") WITH ORDINALITY AS u(element, ord)
				), chr(92), chr(92) || chr(92))::bytea), 'hex'),
				"domainHash" = CASE
					WHEN item."domain" IS NULL THEN NULL
					ELSE encode(sha256(replace(item."domain", chr(92), chr(92) || chr(92))::bytea), 'hex')
				END
		`);
		await queryRunner.query(`ALTER TABLE "registry_item" ALTER COLUMN "keyHash" SET NOT NULL`);
		await queryRunner.query(`ALTER TABLE "registry_item" ALTER COLUMN "scopeHash" SET NOT NULL`);

		// registry_item has not had a uniqueness constraint, so duplicate rows may exist.
		// Preserve rows that dedupe removes so downgrade and manual audit can restore them.
		await queryRunner.query(`
			CREATE TABLE "registry_item_pre_cas_dedupe" AS
			SELECT a.*
			FROM "registry_item" a
			WHERE EXISTS (
				SELECT 1
				FROM "registry_item" b
				WHERE a."id" <> b."id"
					AND a."userId" = b."userId"
					AND a."key" = b."key"
					AND a."scope" = b."scope"
					AND ((a."domain" IS NULL AND b."domain" IS NULL) OR a."domain" = b."domain")
					AND (a."updatedAt" < b."updatedAt" OR (a."updatedAt" = b."updatedAt" AND a."id" < b."id"))
			)
		`);

		// The audit copy must not become a second store for credentials that are
		// local-only in the application model.
		const backupRows = await queryRunner.query('SELECT "id", "key", "scope", "value" FROM "registry_item_pre_cas_dedupe"');
		for (const row of backupRows) {
			const scrubbed = scrubLocalOnlyBackupValue(row.key, row.scope, row.value);
			if (!scrubbed.changed) continue;
			await queryRunner.query(
				'UPDATE "registry_item_pre_cas_dedupe" SET "value" = $2::jsonb WHERE "id" = $1',
				[row.id, JSON.stringify(scrubbed.value === undefined ? null : scrubbed.value)],
			);
		}
		await queryRunner.query(`
			DELETE FROM "registry_item_pre_cas_dedupe" backup
			WHERE NOT EXISTS (
				SELECT 1
				FROM "user"
				WHERE "user"."id" = backup."userId"
			)
		`);
		await queryRunner.query(`
			ALTER TABLE "registry_item_pre_cas_dedupe"
			ADD CONSTRAINT "FK_registry_item_pre_cas_dedupe_user"
			FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE
		`);
		await queryRunner.query(`
			DELETE FROM "registry_item" a
			USING "registry_item" b
			WHERE a."id" <> b."id"
				AND a."userId" = b."userId"
				AND a."key" = b."key"
				AND a."scope" = b."scope"
				AND ((a."domain" IS NULL AND b."domain" IS NULL) OR a."domain" = b."domain")
				AND (a."updatedAt" < b."updatedAt" OR (a."updatedAt" = b."updatedAt" AND a."id" < b."id"))
		`);

		// Index fixed-width coordinate hashes rather than raw key/scope text. The raw
		// columns can exceed PostgreSQL's maximum btree index row size.
		await queryRunner.query(`CREATE UNIQUE INDEX "UQ_registry_item_user_scope_key_null_domain" ON "registry_item" ("keyHash", "scopeHash", "userId") WHERE "domain" IS NULL`);
		await queryRunner.query(`CREATE UNIQUE INDEX "UQ_registry_item_user_domain_scope_key" ON "registry_item" ("domainHash", "keyHash", "scopeHash", "userId") WHERE "domain" IS NOT NULL`);
	}

	async down(queryRunner) {
		await queryRunner.query(`DROP INDEX IF EXISTS "UQ_registry_item_user_domain_scope_key"`);
		await queryRunner.query(`DROP INDEX IF EXISTS "UQ_registry_item_user_scope_key_null_domain"`);

		// Rows removed through the pre-CAS API are tombstones in the new schema. They
		// should stay deleted when returning to the old schema, including their older
		// duplicate rows preserved by the dedupe backup.
		await queryRunner.query(`
			DELETE FROM "registry_item_pre_cas_dedupe" backup
			USING "registry_item" item
			WHERE item."deletedAt" IS NOT NULL
				AND backup."userId" = item."userId"
				AND backup."key" = item."key"
				AND backup."scope" = item."scope"
				AND ((backup."domain" IS NULL AND item."domain" IS NULL) OR backup."domain" = item."domain")
		`);
		await queryRunner.query(`DELETE FROM "registry_item" WHERE "deletedAt" IS NOT NULL`);
		await queryRunner.query(`
			INSERT INTO "registry_item" ("id", "updatedAt", "userId", "key", "value", "scope", "domain", "revision", "deletedAt", "keyHash", "scopeHash", "domainHash")
			SELECT backup."id", backup."updatedAt", backup."userId", backup."key", backup."value", backup."scope", backup."domain", backup."revision", backup."deletedAt", backup."keyHash", backup."scopeHash", backup."domainHash"
			FROM "registry_item_pre_cas_dedupe" backup
			WHERE EXISTS (
				SELECT 1
				FROM "user"
				WHERE "user"."id" = backup."userId"
			)
				AND NOT EXISTS (
					SELECT 1
					FROM "registry_item" currentItem
					WHERE currentItem."userId" = backup."userId"
						AND currentItem."key" = backup."key"
						AND currentItem."scope" = backup."scope"
						AND ((currentItem."domain" IS NULL AND backup."domain" IS NULL) OR currentItem."domain" = backup."domain")
						AND currentItem."revision" > 1
				)
			ON CONFLICT ("id") DO NOTHING
		`);
		await queryRunner.query(`DROP TABLE "registry_item_pre_cas_dedupe"`);

		await queryRunner.query(`COMMENT ON COLUMN "registry_item"."domainHash" IS NULL`);
		await queryRunner.query(`COMMENT ON COLUMN "registry_item"."scopeHash" IS NULL`);
		await queryRunner.query(`COMMENT ON COLUMN "registry_item"."keyHash" IS NULL`);
		await queryRunner.query(`ALTER TABLE "registry_item" DROP COLUMN "domainHash"`);
		await queryRunner.query(`ALTER TABLE "registry_item" DROP COLUMN "scopeHash"`);
		await queryRunner.query(`ALTER TABLE "registry_item" DROP COLUMN "keyHash"`);
		await queryRunner.query(`COMMENT ON COLUMN "registry_item"."deletedAt" IS NULL`);
		await queryRunner.query(`ALTER TABLE "registry_item" DROP COLUMN "deletedAt"`);
		await queryRunner.query(`COMMENT ON COLUMN "registry_item"."revision" IS NULL`);
		await queryRunner.query(`ALTER TABLE "registry_item" DROP COLUMN "revision"`);
	}
}
