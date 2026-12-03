/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
	collectProtectedMigrationChanges,
	parseNameStatusTokens,
	validateOverrideDocument,
} from './check-migration-history.mjs';

const scriptPath = fileURLToPath(new URL('./check-migration-history.mjs', import.meta.url));
const existingMigration = 'packages/backend/migration/1700000000000-existing.js';
const overrideDirectory = '.github/migration-history-overrides';

/**
 * @param {string} cwd
 * @param {string[]} args
 * @returns {string}
 */
function git(cwd, args) {
	return execFileSync('git', [
		'-c', 'user.name=Migration History Test',
		'-c', 'user.email=migration-history@example.com',
		'-c', 'commit.gpgsign=false',
		...args,
	], {
		cwd,
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'pipe'],
	});
}

/**
 * @param {string} repo
 * @param {string} file
 * @param {string} contents
 */
function writeFile(repo, file, contents) {
	const absolute = path.join(repo, file);
	mkdirSync(path.dirname(absolute), { recursive: true });
	writeFileSync(absolute, contents);
}

/**
 * @param {string} repo
 * @param {string[]} files
 * @param {string} message
 */
function commitFiles(repo, files, message) {
	for (const file of files) git(repo, ['add', '--', file]);
	git(repo, ['commit', '-qm', message]);
}

/**
 * @param {import('node:test').TestContext} t
 * @returns {string}
 */
function createRepository(t) {
	const repo = mkdtempSync(path.join(tmpdir(), 'misskey-migration-history-'));
	t.after(() => rmSync(repo, { recursive: true, force: true }));

	git(repo, ['init', '-q', '-b', 'develop']);
	writeFile(repo, existingMigration, 'export class Existing1700000000000 {\n\tasync up() {}\n\tasync down() {}\n}\n');
	commitFiles(repo, [existingMigration], 'add existing migration');
	return repo;
}

/**
 * @param {string} repo
 * @param {string} name
 * @param {unknown} value
 * @returns {string}
 */
function writeOverride(repo, name, value) {
	const file = `${overrideDirectory}/${name}.json`;
	writeFile(repo, file, `${JSON.stringify(value, null, 2)}\n`);
	return file;
}

/**
 * @param {string} repo
 * @returns {import('node:child_process').SpawnSyncReturns<string>}
 */
function runChecker(repo) {
	return spawnSync(process.execPath, [scriptPath, '--base', 'develop'], {
		cwd: repo,
		encoding: 'utf8',
	});
}

test('collectProtectedMigrationChanges は新規追加を許可し、変更・削除・typechangeだけを返す', () => {
	const entries = parseNameStatusTokens([
		'A', 'packages/backend/migration/1700000000001-new.js',
		'M', 'packages/backend/migration/1700000000002-modified.js',
		'D', 'packages/backend/migration/1700000000003-deleted.js',
		'T', 'packages/backend/migration/1700000000004-typechanged.js',
		'M', 'packages/backend/migration/nested/1700000000005-ignored.js',
		'M', 'packages/backend/migration/1700000000006-ignored.ts',
	]);

	assert.deepEqual(collectProtectedMigrationChanges(entries), [
		{ path: 'packages/backend/migration/1700000000002-modified.js', operation: 'modify', statuses: ['M'] },
		{ path: 'packages/backend/migration/1700000000003-deleted.js', operation: 'delete', statuses: ['D'] },
		{ path: 'packages/backend/migration/1700000000004-typechanged.js', operation: 'modify', statuses: ['T'] },
	]);
});

test('validateOverrideDocument は rename の移動先と説明を要求する', () => {
	const validErrors = validateOverrideDocument({
		kind: 'rename',
		reason: 'upstream で migration 名が整理され、同じ内容を新しい名前へ移すため',
		operations: [{
			operation: 'delete',
			path: existingMigration,
			replacement: 'packages/backend/migration/1700000000001-renamed.js',
		}],
	}, 'override.json');
	assert.deepEqual(validErrors, []);

	const invalidErrors = validateOverrideDocument({
		kind: 'rename',
		reason: 'short',
		operations: [{
			operation: 'delete',
			path: existingMigration,
		}],
	}, 'override.json');
	assert.ok(invalidErrors.some((error) => error.includes('reason')));
	assert.ok(invalidErrors.some((error) => error.includes('replacement')));
});

test('migration を触らない差分は PASS になる', (t) => {
	const repo = createRepository(t);
	git(repo, ['checkout', '-qb', 'feature']);
	writeFile(repo, 'notes.txt', 'unrelated\n');
	commitFiles(repo, ['notes.txt'], 'unrelated change');

	const result = runChecker(repo);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /PASS/);
});

test('新規 migration の追加だけなら PASS になる', (t) => {
	const repo = createRepository(t);
	git(repo, ['checkout', '-qb', 'feature']);
	const newMigration = 'packages/backend/migration/1700000000001-new.js';
	writeFile(repo, newMigration, 'export class New1700000000001 {\n\tasync up() {}\n\tasync down() {}\n}\n');
	commitFiles(repo, [newMigration], 'add new migration');

	const result = runChecker(repo);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /PASS/);
});

test('未 commit の既存 migration 変更を FAIL にする', (t) => {
	const repo = createRepository(t);
	git(repo, ['checkout', '-qb', 'feature']);
	writeFile(repo, existingMigration, 'export class Existing1700000000000 {\n\tasync up() { /* changed */ }\n\tasync down() {}\n}\n');

	const result = runChecker(repo);
	assert.equal(result.status, 1);
	assert.match(result.stderr, /変更: packages\/backend\/migration\/1700000000000-existing\.js/);
});

test('既存 migration の削除を FAIL にする', (t) => {
	const repo = createRepository(t);
	git(repo, ['checkout', '-qb', 'feature']);
	git(repo, ['rm', '-q', '--', existingMigration]);

	const result = runChecker(repo);
	assert.equal(result.status, 1);
	assert.match(result.stderr, /削除: packages\/backend\/migration\/1700000000000-existing\.js/);
});

test('upstream-sync override があれば既存 migration 変更を documented exception として許可する', (t) => {
	const repo = createRepository(t);
	git(repo, ['checkout', '-qb', 'feature']);
	writeFile(repo, existingMigration, 'export class Existing1700000000000 {\n\tasync up() { /* upstream default changed */ }\n\tasync down() {}\n}\n');
	const override = writeOverride(repo, 'upstream-sync', {
		kind: 'upstream-sync',
		reason: 'upstream commit が既存 migration の DEFAULT 値を意図的に修正したため、その差分を取り込む',
		operations: [{ operation: 'modify', path: existingMigration }],
	});
	commitFiles(repo, [existingMigration, override], 'sync upstream migration fix');

	const result = runChecker(repo);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /documented exception 1 件/);
	assert.match(result.stdout, /upstream-sync/);
});

test('base branch に既にある override だけでは後続の変更を許可しない', (t) => {
	const repo = createRepository(t);
	const baseOverride = writeOverride(repo, 'already-merged', {
		kind: 'upstream-sync',
		reason: '過去の upstream sync で一度だけ必要になった documented exception',
		operations: [{ operation: 'modify', path: existingMigration }],
	});
	commitFiles(repo, [baseOverride], 'merge old override');
	git(repo, ['checkout', '-qb', 'feature']);
	writeFile(repo, existingMigration, 'export class Existing1700000000000 {\n\tasync up() { /* changed again */ }\n\tasync down() {}\n}\n');
	commitFiles(repo, [existingMigration], 'modify migration again');

	const result = runChecker(repo);
	assert.equal(result.status, 1);
	assert.match(result.stderr, /変更: packages\/backend\/migration\/1700000000000-existing\.js/);
});

test('rename override は移動先追加と組み合わせた削除を許可する', (t) => {
	const repo = createRepository(t);
	git(repo, ['checkout', '-qb', 'feature']);
	const replacement = 'packages/backend/migration/1700000000001-renamed.js';
	git(repo, ['rm', '-q', '--', existingMigration]);
	writeFile(repo, replacement, 'export class Renamed1700000000001 {\n\tasync up() {}\n\tasync down() {}\n}\n');
	const override = writeOverride(repo, 'rename-migration', {
		kind: 'rename',
		reason: 'migration 名の誤りを upstream と同じ名前へ揃えるため、内容を新しいファイルへ移す',
		operations: [{ operation: 'delete', path: existingMigration, replacement }],
	});
	commitFiles(repo, [replacement, override], 'rename migration');

	const result = runChecker(repo);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /documented exception 1 件/);
});

test('不正な override は migration 変更を許可しない', (t) => {
	const repo = createRepository(t);
	git(repo, ['checkout', '-qb', 'feature']);
	writeFile(repo, existingMigration, 'export class Existing1700000000000 {\n\tasync up() { /* changed */ }\n\tasync down() {}\n}\n');
	const override = writeOverride(repo, 'invalid', {
		kind: 'upstream-sync',
		reason: 'short',
		operations: [{ operation: 'modify', path: existingMigration }],
	});
	commitFiles(repo, [existingMigration, override], 'modify migration with invalid override');

	const result = runChecker(repo);
	assert.equal(result.status, 1);
	assert.match(result.stderr, /reason/);
	assert.match(result.stderr, /変更: packages\/backend\/migration\/1700000000000-existing\.js/);
});

test('使われない override は FAIL にする', (t) => {
	const repo = createRepository(t);
	git(repo, ['checkout', '-qb', 'feature']);
	const override = writeOverride(repo, 'unused', {
		kind: 'repair',
		reason: '必要になる予定だったが実際には migration を変更しなかった exception',
		operations: [{ operation: 'modify', path: existingMigration }],
	});
	commitFiles(repo, [override], 'add unused override');

	const result = runChecker(repo);
	assert.equal(result.status, 1);
	assert.match(result.stderr, /override が実際の変更に使われていない/);
});
