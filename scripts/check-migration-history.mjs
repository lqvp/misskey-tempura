/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @ts-check
/**
 * マージ済み migration の変更・削除を検査する。
 *
 * 使い方:
 *   node scripts/check-migration-history.mjs
 *   node scripts/check-migration-history.mjs --base <ref>
 *
 * 終了コード:
 *   0 = 既存 migration の変更・削除なし、またはすべて documented exception
 *   1 = 既存 migration の変更・削除、または override 定義の違反
 *   2 = 引数、Git ref、コマンド起動などの理由で検査不能
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { DEFAULT_INTEGRATION_REFS, findClosestMergeBase, gitLines, gitMergeBase, gitPaths } from './lib/git.mjs';

const MIGRATION_FILE_PATTERN = /^packages\/backend\/migration\/[^/]+\.js$/;
const OVERRIDE_FILE_PATTERN = /^\.github\/migration-history-overrides\/[^/]+\.json$/;
const OVERRIDE_KINDS = new Set(['upstream-sync', 'rename', 'repair']);
const OVERRIDE_OPERATIONS = new Set(['modify', 'delete']);

/** @typedef {'modify' | 'delete'} MigrationOperation */
/** @typedef {'upstream-sync' | 'rename' | 'repair'} OverrideKind */
/** @typedef {{ status: string, path: string }} NameStatusEntry */
/** @typedef {{ path: string, operation: MigrationOperation, statuses: string[] }} ProtectedMigrationChange */
/** @typedef {{ operation: MigrationOperation, path: string, replacement?: string }} OverrideOperation */
/** @typedef {{ file: string, kind?: OverrideKind, reason?: string, operations: OverrideOperation[], errors: string[] }} OverrideDocument */
/** @typedef {{ change: ProtectedMigrationChange, overrideFile: string, kind: OverrideKind }} DocumentedException */

class OperationalError extends Error {}

/**
 * パスが migration 本体かを判定する。
 *
 * @param {string} file
 * @returns {boolean}
 */
export function isProtectedMigrationPath(file) {
	return MIGRATION_FILE_PATTERN.test(file);
}

/**
 * `git diff --name-status -z` の token 列を status/path ペアへ変換する。
 * `--no-renames` 前提なので rename 系の複数パス形式は受理しない。
 *
 * @param {string[]} tokens
 * @returns {NameStatusEntry[]}
 */
export function parseNameStatusTokens(tokens) {
	if (tokens.length % 2 !== 0) {
		throw new OperationalError('git diff --name-status の出力が status/path の対になっていない');
	}

	/** @type {NameStatusEntry[]} */
	const entries = [];
	for (let index = 0; index < tokens.length; index += 2) {
		const status = tokens[index];
		const file = tokens[index + 1];
		if (!/^[A-Z]$/.test(status)) {
			throw new OperationalError(`git diff --name-status の status を解釈できない: ${status}`);
		}
		entries.push({ status, path: file });
	}
	return entries;
}

/**
 * merge-base から見て既存 migration を変える操作だけへ絞り込む。
 * 新規追加 (A) は migration の正規の追加方法なので対象外。
 *
 * @param {NameStatusEntry[]} entries
 * @returns {ProtectedMigrationChange[]}
 */
export function collectProtectedMigrationChanges(entries) {
	/** @type {Map<string, ProtectedMigrationChange>} */
	const changes = new Map();

	for (const entry of entries) {
		if (!isProtectedMigrationPath(entry.path)) continue;

		/** @type {MigrationOperation | null} */
		let operation = null;
		if (entry.status === 'D') operation = 'delete';
		if (entry.status === 'M' || entry.status === 'T') operation = 'modify';
		if (operation === null) continue;

		const existing = changes.get(entry.path);
		if (existing === undefined) {
			changes.set(entry.path, { path: entry.path, operation, statuses: [entry.status] });
			continue;
		}
		if (!existing.statuses.includes(entry.status)) existing.statuses.push(entry.status);
		if (operation === 'delete') existing.operation = 'delete';
	}

	return [...changes.values()].sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * documented exception 1件の JSON 構造を検査する。
 *
 * @param {unknown} document
 * @param {string} file
 * @returns {string[]}
 */
export function validateOverrideDocument(document, file) {
	/** @type {string[]} */
	const errors = [];
	if (document === null || typeof document !== 'object' || Array.isArray(document)) {
		return [`${file}: JSON の最上位は object にすること`];
	}

	const value = /** @type {{ kind?: unknown, reason?: unknown, operations?: unknown }} */ (document);
	if (typeof value.kind !== 'string' || !OVERRIDE_KINDS.has(/** @type {OverrideKind} */ (value.kind))) {
		errors.push(`${file}: kind は upstream-sync / rename / repair のいずれかにすること`);
	}
	if (typeof value.reason !== 'string' || value.reason.trim().length < 20) {
		errors.push(`${file}: reason には誰が読んでも意図が分かる 20 字以上の説明を書くこと`);
	}
	if (!Array.isArray(value.operations) || value.operations.length === 0) {
		errors.push(`${file}: operations は 1 件以上の配列にすること`);
		return errors;
	}

	const seen = new Set();
	for (const [index, operationValue] of value.operations.entries()) {
		const label = `${file}: operations[${index}]`;
		if (operationValue === null || typeof operationValue !== 'object' || Array.isArray(operationValue)) {
			errors.push(`${label}: object にすること`);
			continue;
		}

		const operation = /** @type {{ operation?: unknown, path?: unknown, replacement?: unknown }} */ (operationValue);
		if (typeof operation.operation !== 'string' || !OVERRIDE_OPERATIONS.has(/** @type {MigrationOperation} */ (operation.operation))) {
			errors.push(`${label}: operation は modify / delete のいずれかにすること`);
		}
		if (typeof operation.path !== 'string' || !isProtectedMigrationPath(operation.path)) {
			errors.push(`${label}: path は packages/backend/migration/<name>.js にすること`);
		}
		if (operation.replacement !== undefined) {
			if (operation.operation !== 'delete') {
				errors.push(`${label}: replacement は delete にだけ指定できる`);
			} else if (typeof operation.replacement !== 'string' || !isProtectedMigrationPath(operation.replacement)) {
				errors.push(`${label}: replacement は packages/backend/migration/<name>.js にすること`);
			} else if (operation.replacement === operation.path) {
				errors.push(`${label}: replacement は削除元と別の path にすること`);
			}
		}
		if (value.kind === 'rename') {
			if (operation.operation !== 'delete') {
				errors.push(`${label}: kind rename では delete だけを指定できる`);
			}
			if (operation.replacement === undefined) {
				errors.push(`${label}: kind rename では replacement を指定して移動先を明示すること`);
			}
		}

		if (typeof operation.operation === 'string' && typeof operation.path === 'string') {
			const key = `${operation.operation}\0${operation.path}`;
			if (seen.has(key)) errors.push(`${label}: 同じ operation/path が重複している`);
			seen.add(key);
		}
	}

	return errors;
}

/**
 * JSON 文字列を documented exception として読み込む。
 *
 * @param {string} file
 * @param {string} text
 * @returns {OverrideDocument}
 */
export function parseOverrideDocument(file, text) {
	/** @type {unknown} */
	let parsed;
	try {
		parsed = JSON.parse(text);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { file, operations: [], errors: [`${file}: JSON として解釈できない — ${message}`] };
	}

	const errors = validateOverrideDocument(parsed, file);
	if (errors.length > 0) return { file, operations: [], errors };

	const value = /** @type {{ kind: OverrideKind, reason: string, operations: OverrideOperation[] }} */ (parsed);
	return {
		file,
		kind: value.kind,
		reason: value.reason,
		operations: value.operations,
		errors,
	};
}

/**
 * diff entries と documented exception を突き合わせる。
 *
 * @param {NameStatusEntry[]} entries
 * @param {OverrideDocument[]} overrideDocuments
 * @returns {{ violations: ProtectedMigrationChange[], documented: DocumentedException[], errors: string[] }}
 */
export function evaluateMigrationHistory(entries, overrideDocuments) {
	const changes = collectProtectedMigrationChanges(entries);
	const addedMigrationPaths = new Set(entries
		.filter((entry) => entry.status === 'A' && isProtectedMigrationPath(entry.path))
		.map((entry) => entry.path));

	/** @type {string[]} */
	const errors = [];
	/** @type {Map<string, { document: OverrideDocument, operation: OverrideOperation }>} */
	const overrideByKey = new Map();

	for (const document of overrideDocuments) {
		errors.push(...document.errors);
		if (document.errors.length > 0) continue;

		for (const operation of document.operations) {
			const key = `${operation.operation}\0${operation.path}`;
			if (overrideByKey.has(key)) {
				errors.push(`${document.file}: ${operation.operation} ${operation.path} は他の override と重複している`);
				continue;
			}
			overrideByKey.set(key, { document, operation });

			if (document.kind === 'rename' && operation.replacement !== undefined && !addedMigrationPaths.has(operation.replacement)) {
				errors.push(`${document.file}: rename の replacement がこの差分で追加されていない: ${operation.replacement}`);
			}
		}
	}

	/** @type {ProtectedMigrationChange[]} */
	const violations = [];
	/** @type {DocumentedException[]} */
	const documented = [];
	const usedKeys = new Set();

	for (const change of changes) {
		const key = `${change.operation}\0${change.path}`;
		const override = overrideByKey.get(key);
		if (override === undefined) {
			violations.push(change);
			continue;
		}
		usedKeys.add(key);
		documented.push({
			change,
			overrideFile: override.document.file,
			kind: /** @type {OverrideKind} */ (override.document.kind),
		});
	}

	for (const [key, override] of overrideByKey) {
		if (usedKeys.has(key)) continue;
		const [operation, file] = key.split('\0');
		errors.push(`${override.document.file}: override が実際の変更に使われていない: ${operation} ${file}`);
	}

	return { violations, documented, errors };
}

/**
 * 明示 ref または最も近い統合先から merge-base を選ぶ。
 *
 * @param {string | null} explicitRef
 * @returns {string}
 */
function resolveMergeBase(explicitRef) {
	if (explicitRef !== null) return gitMergeBase(explicitRef);

	try {
		return findClosestMergeBase(DEFAULT_INTEGRATION_REFS);
	} catch (error) {
		const detail = error instanceof Error ? ` — ${error.message}` : '';
		throw new OperationalError(`統合先の merge-base を解決できない。--base <ref> または MISSKEY_BASE_REF を指定すること${detail}`);
	}
}

/**
 * CLI 引数または環境変数から基準 ref を取り出す。
 *
 * @param {string[]} args
 * @returns {string | null | undefined}
 */
function parseBaseRef(args) {
	if (args.length === 0) return process.env.MISSKEY_BASE_REF || null;
	if (args.length === 2 && args[0] === '--base' && args[1] !== '' && !args[1].startsWith('--')) return args[1];
	return undefined;
}

/**
 * 差分に追加された override JSON を読み込む。untracked も shipping 検査と同じく扱う。
 *
 * @param {string[]} files
 * @returns {OverrideDocument[]}
 */
function loadOverrideDocuments(files) {
	return files.sort().map((file) => {
		try {
			return parseOverrideDocument(file, readFileSync(file, 'utf8'));
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			return { file, operations: [], errors: [`${file}: 内容を読み取れない — ${message}`] };
		}
	});
}

/**
 * migration 履歴検査を実行し、終了コードを返す。
 *
 * @returns {number}
 */
function main() {
	const baseRef = parseBaseRef(process.argv.slice(2));
	if (baseRef === undefined) {
		console.error('usage: node scripts/check-migration-history.mjs [--base <ref>]');
		return 2;
	}

	try {
		const repoRoot = gitLines(['rev-parse', '--show-toplevel'])[0];
		if (repoRoot === undefined) throw new OperationalError('git リポジトリの外で実行された');
		process.chdir(repoRoot);

		const base = resolveMergeBase(baseRef);
		const diffTokens = gitPaths([
			'diff',
			'--name-status',
			'--no-renames',
			'-z',
			base,
			'--',
			'packages/backend/migration',
			'.github/migration-history-overrides',
		], { quiet: true });
		const untrackedFiles = gitPaths([
			'ls-files',
			'--others',
			'--exclude-standard',
			'-z',
			'--',
			'packages/backend/migration',
			'.github/migration-history-overrides',
		], { quiet: true });
		const entries = [
			...parseNameStatusTokens(diffTokens),
			...untrackedFiles.map((file) => ({ status: 'A', path: file })),
		];
		const overrideFiles = [...new Set(entries
			.filter((entry) => entry.status === 'A' && OVERRIDE_FILE_PATTERN.test(entry.path))
			.map((entry) => entry.path))];
		const result = evaluateMigrationHistory(entries, loadOverrideDocuments(overrideFiles));

		if (result.violations.length > 0 || result.errors.length > 0) {
			console.error('Merged migration history: FAIL');
			for (const violation of result.violations) {
				const operation = violation.operation === 'delete' ? '削除' : '変更';
				console.error(`  ${operation}: ${violation.path}`);
			}
			for (const error of result.errors) console.error(`  override: ${error}`);
			console.error('');
			console.error('マージ済み migration は変更/削除しないでください。スキーマ変更は新しい migration で行います。');
			console.error('upstream sync / rename / repair の意図的な例外だけ、`.github/migration-history-overrides/*.json` を同じ PR で追加して kind/reason/operations を記録してください。');
			console.error('詳細: docs/contributing/backend.md#マージ済-migration-の変更検査');
			return 1;
		}

		if (result.documented.length === 0) {
			console.log('Merged migration history: PASS');
		} else {
			console.log(`Merged migration history: PASS (documented exception ${result.documented.length} 件)`);
			for (const exception of result.documented) {
				console.log(`  documented: ${exception.change.operation} ${exception.change.path} (${exception.kind}, ${exception.overrideFile})`);
			}
		}
		return 0;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error(`Merged migration history: 検査不能 — ${message}`);
		return 2;
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	process.exitCode = main();
}
