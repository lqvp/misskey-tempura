/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import semver from 'semver';
import {
	extractTempuraVersion,
	getRetiredKeyIds,
	RELEASE_MANIFEST_MAX_RELEASES,
	RELEASE_MANIFEST_MAX_REVOKED_KEY_IDS,
	RELEASE_MANIFEST_MAX_VALIDITY_DAYS,
	RELEASE_MANIFEST_PATHS,
	RELEASE_SIGNATURE_FAMILY,
	serializeReleasePayload,
	TRUSTED_RELEASE_KEYS,
	validateReleasePayload,
	verifySignedReleaseManifest,
} from '../packages/backend/src/core/TempuraReleaseManifest.ts';
import {
	DEFAULT_KEY_DIR,
	EncryptedFileKeyProvider,
	getKeyFilePath,
	readKeyFile,
} from './tempura-release-keyfile.mjs';
import { readPassphrase } from './tempura-release-prompt.mjs';
import * as readline from 'node:readline/promises';

const DEFAULT_VALID_DAYS = { stable: 180, dev: 90 };
const MAX_RETAINED_RELEASES = { stable: 20, dev: 40 };
const RELEASE_URL_BASE = 'https://github.com/lqvp/misskey-tempura/releases/tag/v';

function readJson(filePath) {
	return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJsonAtomically(filePath, value) {
	const directory = path.dirname(filePath);
	const temporaryPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
	try {
		fs.writeFileSync(temporaryPath, `${JSON.stringify(value, null, '\t')}\n`, 'utf8');
		fs.renameSync(temporaryPath, filePath);
	} catch (error) {
		try {
			fs.rmSync(temporaryPath, { force: true });
		} catch {
			// 一時ファイルの削除に失敗しても、元のエラーを優先する
		}
		throw error;
	}
}

function buildPackageVersionText(filePath, newVersion) {
	const text = fs.readFileSync(filePath, 'utf8');
	const parsed = JSON.parse(text);
	if (typeof parsed.version !== 'string') throw new Error(`${filePath} に version がありません`);
	if (parsed.version === newVersion) return null;
	const replaced = text.replace(/^(\s*"version"\s*:\s*")[^"]*(")/m, `$1${newVersion}$2`);
	const replacedParsed = JSON.parse(replaced);
	if (replacedParsed.version !== newVersion) throw new Error(`${filePath} の version を更新できませんでした`);
	return replaced;
}

function resolvePackageVersion({ cwd, channel, requestedVersion }) {
	const rootPackage = readJson(path.join(cwd, 'package.json'));
	const current = rootPackage.version;
	if (typeof current !== 'string') throw new Error('package.json に version がありません');
	const currentTempura = extractTempuraVersion(current);
	if (currentTempura == null) throw new Error(`Tempura バージョンを抽出できません: ${current}`);
	const markerIndex = current.indexOf('-tempura-');
	const prefix = current.slice(0, markerIndex);

	let nextFull;
	if (requestedVersion != null) {
		if (requestedVersion.includes('-tempura-')) {
			nextFull = requestedVersion;
		} else {
			const valid = semver.valid(requestedVersion);
			if (valid == null) throw new Error(`--version が semver ではありません: ${requestedVersion}`);
			nextFull = `${prefix}-tempura-${valid}`;
		}
		const nextTempura = extractTempuraVersion(nextFull);
		if (nextTempura == null) throw new Error(`--version から Tempura バージョンを抽出できません: ${nextFull}`);
		if (channel === 'stable' && semver.prerelease(nextTempura) != null) {
			throw new Error(`stable の --version にプレリリースは指定できません: ${nextTempura}`);
		}
		if (channel === 'dev' && semver.prerelease(nextTempura) == null) {
			throw new Error(`dev の --version にはプレリリースを指定してください: ${nextTempura}`);
		}
	} else if (channel === 'stable') {
		if (semver.prerelease(currentTempura) == null) {
			throw new Error(`stable の prepare には -dev のバージョンが必要です: ${currentTempura}`);
		}
		const parsed = semver.parse(currentTempura);
		if (parsed == null) throw new Error(`Tempura バージョンを解析できません: ${currentTempura}`);
		nextFull = `${prefix}-tempura-${parsed.major}.${parsed.minor}.${parsed.patch}`;
	} else {
		if (semver.prerelease(currentTempura) == null) {
			throw new Error(`dev の prepare にはプレリリースのバージョンが必要です: ${currentTempura}`);
		}
		nextFull = current;
	}

	const nextTempura = extractTempuraVersion(nextFull);
	if (nextTempura == null) throw new Error(`Tempura バージョンを抽出できません: ${nextFull}`);
	return { current, nextFull, currentTempura, nextTempura };
}

function normalizeRevokedKeyIds(value) {
	if (!Array.isArray(value) || !value.every((id) => typeof id === 'string' && id.length > 0)) {
		throw new Error('revokedKeyIds が文字列の配列ではありません');
	}
	const normalized = [...new Set(value)].sort();
	if (normalized.length > RELEASE_MANIFEST_MAX_REVOKED_KEY_IDS) {
		throw new Error(`revokedKeyIds が上限 ${RELEASE_MANIFEST_MAX_REVOKED_KEY_IDS} 件を超えています`);
	}
	return normalized;
}

function parsePayloadFromEnvelope(envelope, filePath) {
	if (typeof envelope !== 'object' || envelope == null || envelope.schemaVersion !== 2 || typeof envelope.payload !== 'string') {
		throw new Error(`マニフェストの形式が不正です: ${filePath}`);
	}
	const payload = JSON.parse(envelope.payload);
	if (typeof payload !== 'object' || payload == null) throw new Error(`payload がオブジェクトではありません: ${filePath}`);
	return payload;
}

function readManifestEnvelope(filePath) {
	if (!fs.existsSync(filePath)) return null;
	const envelope = readJson(filePath);
	if (typeof envelope !== 'object' || envelope == null || envelope.schemaVersion !== 2 || typeof envelope.payload !== 'string' || !Array.isArray(envelope.signatures)) {
		throw new Error(`マニフェストの形式が不正です: ${filePath}`);
	}
	return envelope;
}

function readManifestPayload(filePath) {
	const envelope = readManifestEnvelope(filePath);
	if (envelope == null) return null;
	return parsePayloadFromEnvelope(envelope, filePath);
}

function makeReleaseEntry(version) {
	return {
		version,
		releaseUrl: `${RELEASE_URL_BASE}${version}`,
		prerelease: semver.prerelease(version) != null,
	};
}

function sortAndLimitReleases(releases, channel, refresh) {
	const sorted = [...releases].sort((a, b) => semver.compare(a.version, b.version));
	if (refresh) {
		if (sorted.length > RELEASE_MANIFEST_MAX_RELEASES) {
			throw new Error(`refresh 対象のリリース数が上限を超えています: ${sorted.length} > ${RELEASE_MANIFEST_MAX_RELEASES}`);
		}
		return sorted;
	}
	const limited = channel === 'stable'
		? sorted.filter((release) => !release.prerelease)
		: sorted;
	return limited.slice(-MAX_RETAINED_RELEASES[channel]);
}

function buildManifestPayload({ channel, existing, version, refresh, validDays, now }) {
	const issuedAt = now.toISOString();
	const expiresAt = new Date(now.getTime() + validDays * 24 * 60 * 60 * 1000).toISOString();
	if (existing != null) {
		if (existing.channel !== channel) throw new Error(`既存マニフェストのチャネルが一致しません: ${existing.channel} != ${channel}`);
		if (!Number.isSafeInteger(existing.sequence) || existing.sequence < 1) {
			throw new Error('既存マニフェストの sequence が不正です');
		}
		if (!Array.isArray(existing.releases)) throw new Error('既存マニフェストの releases が配列ではありません');
		if (!Array.isArray(existing.revokedKeyIds)) throw new Error('既存マニフェストの revokedKeyIds が配列ではありません');
	}
	const existingReleases = existing?.releases ?? [];
	let releases = existingReleases;

	if (!refresh && version != null) {
		const entry = makeReleaseEntry(version);
		releases = [...existingReleases.filter((release) => release.version !== version), entry];
	}

	releases = sortAndLimitReleases(releases, channel, refresh);
	const revokedKeyIds = normalizeRevokedKeyIds(existing?.revokedKeyIds ?? []);
	const sequence = (existing?.sequence ?? 0) + 1;

	return {
		schemaVersion: 2,
		channel,
		sequence,
		issuedAt,
		expiresAt,
		releases,
		revokedKeyIds,
	};
}

function buildDraftManifest(payload) {
	const serialized = serializeReleasePayload(payload);
	const envelope = { schemaVersion: 2, payload: serialized, signatures: [] };
	return {
		envelope,
		payload: serialized,
		payloadSha256: crypto.createHash('sha256').update(Buffer.from(serialized, 'utf8')).digest('hex'),
		text: `${JSON.stringify(envelope, null, '\t')}\n`,
	};
}

function applyFileChanges(changes) {
	const applied = [];
	try {
		for (const change of changes) {
			const original = fs.existsSync(change.filePath) ? fs.readFileSync(change.filePath, 'utf8') : null;
			applied.push({ filePath: change.filePath, original });
			fs.writeFileSync(change.filePath, change.content, 'utf8');
		}
	} catch (error) {
		let rollbackError = null;
		for (const entry of [...applied].reverse()) {
			try {
				if (entry.original == null) {
					fs.rmSync(entry.filePath, { force: true });
				} else {
					fs.writeFileSync(entry.filePath, entry.original, 'utf8');
				}
			} catch (restoreError) {
				rollbackError = restoreError;
			}
		}
		if (rollbackError != null) {
			throw new Error(`${error instanceof Error ? error.message : String(error)}; 巻き戻しにも失敗しました: ${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`);
		}
		throw error;
	}
}

function assertValidDays(validDays) {
	if (!Number.isInteger(validDays) || validDays < 1 || validDays > RELEASE_MANIFEST_MAX_VALIDITY_DAYS) {
		throw new Error(`--valid-days は 1 以上 ${RELEASE_MANIFEST_MAX_VALIDITY_DAYS} 以下で指定してください`);
	}
}

function channelFiles(cwd, channel) {
	const stablePath = path.join(cwd, RELEASE_MANIFEST_PATHS.stable);
	const devPath = path.join(cwd, RELEASE_MANIFEST_PATHS.dev);
	if (channel === 'stable') return [{ channel: 'stable', filePath: stablePath }, { channel: 'dev', filePath: devPath }];
	return [{ channel: 'dev', filePath: devPath }];
}

export function prepareRelease({ cwd, channel, version = null, validDays = null, refresh = false, allowNew = false, now = new Date() }) {
	if (validDays != null) assertValidDays(validDays);

	let resolved = null;
	const changes = [];
	if (!refresh) {
		resolved = resolvePackageVersion({ cwd, channel, requestedVersion: version });
		const rootPackagePath = path.join(cwd, 'package.json');
		const misskeyJsPackagePath = path.join(cwd, 'packages/misskey-js/package.json');
		const rootText = buildPackageVersionText(rootPackagePath, resolved.nextFull);
		if (rootText != null) changes.push({ filePath: rootPackagePath, content: rootText });
		if (fs.existsSync(misskeyJsPackagePath)) {
			const misskeyJsText = buildPackageVersionText(misskeyJsPackagePath, resolved.nextFull);
			if (misskeyJsText != null) changes.push({ filePath: misskeyJsPackagePath, content: misskeyJsText });
		}
		if (channel === 'stable') {
			const releaseJsonPath = path.join(cwd, 'scripts/tempura-release.json');
			if (fs.existsSync(releaseJsonPath)) {
				const releaseJsonText = buildPackageVersionText(releaseJsonPath, resolved.nextFull);
				if (releaseJsonText != null) changes.push({ filePath: releaseJsonPath, content: releaseJsonText });
			}
		}
	}

	const written = [];
	for (const target of channelFiles(cwd, channel)) {
		const existing = readManifestPayload(target.filePath);
		if (existing == null) {
			if (refresh) throw new Error(`refresh 対象のマニフェストがありません: ${target.filePath}`);
			if (!allowNew) throw new Error(`マニフェストがありません: ${target.filePath}（新規作成する場合は --allow-new を指定してください）`);
		}
		const payload = buildManifestPayload({
			channel: target.channel,
			existing,
			version: resolved?.nextTempura ?? null,
			refresh,
			validDays: validDays ?? DEFAULT_VALID_DAYS[target.channel],
			now,
		});
		const result = buildDraftManifest(payload);
		changes.push({ filePath: target.filePath, content: result.text });
		written.push({ ...target, payload: result.payload, payloadSha256: result.payloadSha256 });
	}

	applyFileChanges(changes);

	if (channel === 'dev' && !refresh && resolved != null && resolved.current === resolved.nextFull) {
		console.warn('警告: package.json のバージョンが変わらないため、この push では release.yml が起動しません');
	}

	return { resolved, written };
}

export function refreshRelease({ cwd, channel, validDays = null, now = new Date() }) {
	return prepareRelease({ cwd, channel, version: null, validDays, refresh: true, now });
}

function readPackageVersion(cwd) {
	const root = readJson(path.join(cwd, 'package.json'));
	return typeof root.version === 'string' ? root.version : null;
}

function getPayloadSha256(envelope) {
	return crypto.createHash('sha256').update(Buffer.from(envelope.payload, 'utf8')).digest('hex');
}

function latestReleaseForConfirmation(payload) {
	const releases = [...payload.releases].sort((a, b) => semver.compare(a.version, b.version));
	const release = payload.channel === 'dev'
		? releases[releases.length - 1]
		: releases.filter((entry) => !entry.prerelease).at(-1);
	if (release == null) throw new Error('確認に使うリリースがありません');
	return release;
}

function getDefaultSigningKeyIds(registry, useBackup) {
	const ids = [];
	for (const family of ['ml-dsa', 'slh-dsa']) {
		const candidates = Object.values(registry)
			.filter((key) => RELEASE_SIGNATURE_FAMILY[key.alg] === family)
			.filter((key) => key.status === (useBackup ? 'backup' : 'active'))
			.filter((key) => {
				const role = key.keyId.split('-')[1];
				return role === (useBackup ? 'backup' : 'main');
			})
			.sort((a, b) => {
				const aGeneration = Number(a.keyId.split('-')[2]);
				const bGeneration = Number(b.keyId.split('-')[2]);
				return bGeneration - aGeneration;
			});
		const selected = candidates[0];
		if (selected == null) {
			throw new Error(`${family} の${useBackup ? 'バックアップ' : 'メイン'}鍵がレジストリにありません`);
		}
		ids.push(selected.keyId);
	}
	return ids;
}

function resolveSigningKeyIds(registry, { keys, useBackup }) {
	if (keys != null && keys.length > 0) {
		const unique = [...new Set(keys)];
		for (const keyId of unique) {
			const key = registry[keyId];
			if (key == null) throw new Error(`レジストリにない鍵です: ${keyId}`);
			if (key.status !== 'active' && key.status !== 'backup') throw new Error(`署名に使えない状態の鍵です: ${keyId}`);
		}
		const families = new Set(unique.map((keyId) => RELEASE_SIGNATURE_FAMILY[registry[keyId].alg]));
		if (!families.has('ml-dsa') || !families.has('slh-dsa')) throw new Error('ML-DSA と SLH-DSA の両方の鍵を指定してください');
		return unique;
	}
	return getDefaultSigningKeyIds(registry, useBackup);
}

function getKeyFingerprint(key) {
	return key.spkiSha256;
}

export async function signRelease({
	cwd,
	channel,
	keyDir = DEFAULT_KEY_DIR,
	registry = TRUSTED_RELEASE_KEYS,
	useBackup = false,
	keys = null,
	readPassphraseFor = async ({ keyId }) => await readPassphrase({ label: `パスフレーズ (${keyId})` }),
	readConfirmation = async (prompt) => await readlineQuestion(prompt),
	now = new Date(),
}) {
	if (process.env.CI) throw new Error('CI では署名しません');
	const keyIds = resolveSigningKeyIds(registry, { keys, useBackup });
	for (const keyId of keyIds) {
		const keyFile = readKeyFile(getKeyFilePath(keyId, keyDir));
		if (keyFile.kdf === 'none') {
			console.warn(`警告: ${keyId} はパスフレーズなしの平文鍵です。ファイル権限 0600 を維持し、本番ではパスフレーズ付き鍵を使ってください。`);
		}
	}
	const targets = channelFiles(cwd, channel).map((target) => {
		const envelope = readManifestEnvelope(target.filePath);
		if (envelope == null) throw new Error(`マニフェストがありません: ${target.filePath}`);
		if (envelope.signatures.length !== 0) throw new Error(`未署名の下書きではありません: ${target.filePath}`);
		const payload = parsePayloadFromEnvelope(envelope, target.filePath);
		const validation = validateReleasePayload(payload, {
			channel: target.channel,
			nowMs: now.getTime(),
			registry,
			revokedKeyIds: new Set(getRetiredKeyIds(registry)),
		});
		if (!validation.ok) throw new Error(`payload が検証できません (${target.filePath}): ${validation.error}`);
		if (validation.payload.channel !== target.channel) throw new Error(`チャネルが一致しません: ${target.filePath}`);
		return { ...target, envelope, payload: validation.payload, payloadSha256: getPayloadSha256(envelope) };
	});

	for (const target of targets) {
		const release = latestReleaseForConfirmation(target.payload);
		console.log(`署名対象: ${target.filePath}`);
		console.log(`チャネル: ${target.channel}`);
		console.log(`バージョン: ${release.version}`);
		console.log(`sequence: ${target.payload.sequence}`);
		console.log(`issuedAt: ${target.payload.issuedAt}`);
		console.log(`expiresAt: ${target.payload.expiresAt}`);
		console.log(`payloadSha256: ${target.payloadSha256}`);
		console.log(`使用する鍵: ${keyIds.map((keyId) => `${keyId} (${getKeyFingerprint(registry[keyId])})`).join(', ')}`);
		const phrase = `SIGN ${target.channel} ${release.version} ${target.payloadSha256.slice(0, 8)}`;
		const answer = await readConfirmation(`${phrase} を入力してください: `);
		if (answer.trim() !== phrase) throw new Error('確認文字列が一致しません');
	}

	const passphraseCache = new Map();
	const provider = new EncryptedFileKeyProvider({
		keyDir,
		readPassphrase: async (keyId) => {
			if (!passphraseCache.has(keyId)) {
				passphraseCache.set(keyId, await readPassphraseFor({ keyId }));
			}
			return passphraseCache.get(keyId);
		},
	});

	const signedTargets = [];
	for (const target of targets) {
		const message = Buffer.from(`misskey-tempura-release-manifest-v2\n${target.envelope.payload}`, 'utf8');
		const signatures = [];
		for (const keyId of keyIds) {
			const key = registry[keyId];
			const privateKey = await provider.getPrivateKey(keyId);
			const signature = crypto.sign(null, message, privateKey).toString('base64');
			signatures.push({ keyId, alg: key.alg, sig: signature });
		}
		signatures.sort((a, b) => a.keyId.localeCompare(b.keyId));
		const envelope = { schemaVersion: 2, payload: target.envelope.payload, signatures };
		const verification = verifySignedReleaseManifest(envelope, {
			channel: target.channel,
			nowMs: now.getTime(),
			registry,
			revokedKeyIds: new Set(getRetiredKeyIds(registry)),
		});
		if (!verification.ok) throw new Error(`自己検証に失敗しました (${target.filePath}): ${verification.error}`);
		signedTargets.push({ ...target, envelope });
	}

	for (const target of signedTargets) {
		writeJsonAtomically(target.filePath, target.envelope);
		console.log(`署名しました: ${target.filePath}`);
	}
	return signedTargets;
}

async function readlineQuestion(prompt) {
	if (!process.stdin.isTTY) throw new Error('確認文字列の入力は対話端末で実行してください');
	const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
	try {
		return await rl.question(prompt);
	} finally {
		rl.close();
	}
}

function readManifestAtRef(cwd, ref, channel, registry) {
	const manifestPath = RELEASE_MANIFEST_PATHS[channel];
	let raw;
	try {
		raw = execFileSync('git', ['show', `${ref}:${manifestPath}`], { cwd, encoding: 'utf8' });
	} catch {
		return null;
	}
	const envelope = JSON.parse(raw);
	const payload = parsePayloadFromEnvelope(envelope, `${ref}:${manifestPath}`);
	const issuedAtMs = Date.parse(payload.issuedAt);
	// base は過去のマニフェストなので、現在 retired の鍵でも当時の署名を検証できるようにする。
	// 鍵の削除ではなく retired への変更を前提とする（設計 5.9）。
	const baseRegistry = Object.fromEntries(Object.entries(registry).map(([keyId, key]) => [
		keyId,
		key.status === 'retired' ? { ...key, status: 'active' } : key,
	]));
	const verification = verifySignedReleaseManifest(envelope, {
		channel,
		nowMs: Number.isFinite(issuedAtMs) ? issuedAtMs : Date.now(),
		registry: baseRegistry,
		revokedKeyIds: new Set(),
	});
	if (!verification.ok) {
		throw new Error(`--base-ref のマニフェストを検証できません (${ref}:${manifestPath}): ${verification.error}${verification.detail == null ? '' : ` (${verification.detail})`}`);
	}
	return { envelope, payload: verification.payload, payloadSha256: verification.payloadSha256 };
}

export function verifyRelease({ cwd, channel, requireVersionMatch = false, baseRef = null, checkDev = false, file = null, registry = TRUSTED_RELEASE_KEYS, nowMs = Date.now() }) {
	const targets = [channelFiles(cwd, channel)[0]];
	if (file != null) targets[0] = { ...targets[0], filePath: path.resolve(cwd, file) };
	const results = [];

	for (const target of targets) {
		const envelope = readManifestEnvelope(target.filePath);
		if (envelope == null) throw new Error(`マニフェストがありません: ${target.filePath}`);
		const verification = verifySignedReleaseManifest(envelope, {
			channel: target.channel,
			nowMs,
			registry,
			revokedKeyIds: new Set(getRetiredKeyIds(registry)),
		});
		if (!verification.ok) throw new Error(`検証に失敗しました (${target.filePath}): ${verification.error}${verification.detail == null ? '' : ` (${verification.detail})`}`);

		if (requireVersionMatch) {
			const packageVersion = readPackageVersion(cwd);
			const tempuraVersion = packageVersion == null ? null : extractTempuraVersion(packageVersion);
			if (tempuraVersion == null) throw new Error('package.json のバージョンから Tempura バージョンを抽出できません');
			if (!verification.payload.releases.some((release) => release.version === tempuraVersion)) {
				throw new Error(`payload に package.json のバージョンがありません: ${tempuraVersion}`);
			}
		}

		if (baseRef != null) {
			const base = readManifestAtRef(cwd, baseRef, target.channel, registry);
			if (base != null) {
				if (verification.payload.sequence < base.payload.sequence) {
					throw new Error(`ロールバックを検出しました: ${verification.payload.sequence} < ${base.payload.sequence}`);
				}
				if (verification.payload.sequence === base.payload.sequence && verification.payloadSha256 !== base.payloadSha256) {
					throw new Error('同じ sequence で内容が異なるマニフェストを検出しました');
				}
			}
		}

		results.push({ ...target, payload: verification.payload, payloadSha256: verification.payloadSha256 });
	}

	if (channel === 'stable' && checkDev) {
		const stableResult = results[0];
		const devTarget = channelFiles(cwd, 'dev')[0];
		const devEnvelope = readManifestEnvelope(devTarget.filePath);
		if (devEnvelope == null) throw new Error(`dev マニフェストがありません: ${devTarget.filePath}`);
		const devVerification = verifySignedReleaseManifest(devEnvelope, {
			channel: 'dev',
			nowMs,
			registry,
			revokedKeyIds: new Set(getRetiredKeyIds(registry)),
		});
		if (!devVerification.ok) throw new Error(`dev マニフェストの検証に失敗しました: ${devVerification.error}`);
		const stableVersion = stableResult.payload.releases.filter((release) => !release.prerelease)
			.map((release) => release.version)
			.sort(semver.compare)
			.at(-1);
		if (stableVersion == null) throw new Error('stable マニフェストに安定版リリースがありません');
		if (!devVerification.payload.releases.some((release) => release.version === stableVersion)) {
			throw new Error(`dev マニフェストに stable バージョンがありません: ${stableVersion}`);
		}
		results.push({ ...devTarget, payload: devVerification.payload, payloadSha256: devVerification.payloadSha256 });
	}

	for (const result of results) {
		const remainingMs = Date.parse(result.payload.expiresAt) - nowMs;
		if (remainingMs < 30 * 24 * 60 * 60 * 1000) {
			const days = Math.floor(remainingMs / (24 * 60 * 60 * 1000));
			console.warn(`警告: ${result.filePath} の有効期限が ${days} 日後に迫っています`);
		}
		console.log(`検証 OK: ${result.filePath} (channel=${result.channel}, sequence=${result.payload.sequence}, payloadSha256=${result.payloadSha256})`);
	}
	return results;
}

export function assertGitPreconditions(cwd) {
	const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
	if (branch !== 'develop') throw new Error(`prepare/refresh は develop ブランチで実行してください (現在: ${branch})`);
	const status = execFileSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8' }).trim();
	if (status.length > 0) throw new Error('作業ツリーに未コミットの変更があります');
}

function usage() {
	console.log(`Usage:
  pnpm tempura:release:prepare --channel=stable|dev [--version=<full or tempura version>] [--valid-days=N] [--allow-new]
  pnpm tempura:release:sign --channel=stable|dev [--use-backup] [--keys=keyId,keyId] [--key-dir=DIR]
  pnpm tempura:release:verify --channel=stable|dev [--require-version-match] [--base-ref=REF] [--check-dev]
  pnpm tempura:release:refresh --channel=stable|dev [--valid-days=N]`);
}

function parseCommon(argv, options) {
	const { values } = parseArgs({ args: argv, options, allowPositionals: false });
	return values;
}

export async function main(argv = process.argv.slice(2)) {
	const command = argv[0];
	const rest = argv.slice(1);
	if (command == null || command === '--help' || command === '-h') {
		usage();
		return;
	}
	const cwd = process.cwd();

	if (command === 'prepare') {
		const values = parseCommon(rest, {
			channel: { type: 'string' },
			version: { type: 'string' },
			'valid-days': { type: 'string' },
			refresh: { type: 'boolean', default: false },
			'allow-new': { type: 'boolean', default: false },
		});
		if (values.channel !== 'stable' && values.channel !== 'dev') throw new Error('--channel=stable|dev を指定してください');
		const validDays = values['valid-days'] == null ? null : Number(values['valid-days']);
		assertGitPreconditions(cwd);
		const result = prepareRelease({
			cwd,
			channel: values.channel,
			version: values.version ?? null,
			validDays,
			refresh: values.refresh,
			allowNew: values['allow-new'],
		});
		for (const item of result.written) {
			console.log(`下書きを作成しました: ${item.filePath}`);
			console.log(`  channel=${item.channel} sequence=${JSON.parse(item.payload).sequence} payloadSha256=${item.payloadSha256}`);
		}
		if (result.resolved != null) console.log(`バージョン: ${result.resolved.current} -> ${result.resolved.nextFull}`);
		console.log(`次: pnpm tempura:release:sign --channel=${values.channel}`);
		return;
	}

	if (command === 'refresh') {
		const values = parseCommon(rest, {
			channel: { type: 'string' },
			'valid-days': { type: 'string' },
		});
		if (values.channel !== 'stable' && values.channel !== 'dev') throw new Error('--channel=stable|dev を指定してください');
		const validDays = values['valid-days'] == null ? null : Number(values['valid-days']);
		assertGitPreconditions(cwd);
		const result = refreshRelease({ cwd, channel: values.channel, validDays });
		for (const item of result.written) {
			console.log(`更新用の下書きを作成しました: ${item.filePath}`);
			console.log(`  channel=${item.channel} sequence=${JSON.parse(item.payload).sequence} payloadSha256=${item.payloadSha256}`);
		}
		console.log(`次: pnpm tempura:release:sign --channel=${values.channel}`);
		return;
	}

	if (command === 'sign') {
		const values = parseCommon(rest, {
			channel: { type: 'string' },
			'use-backup': { type: 'boolean', default: false },
			keys: { type: 'string' },
			'key-dir': { type: 'string' },
		});
		if (values.channel !== 'stable' && values.channel !== 'dev') throw new Error('--channel=stable|dev を指定してください');
		await signRelease({
			cwd,
			channel: values.channel,
			keyDir: values['key-dir'] ?? DEFAULT_KEY_DIR,
			useBackup: values['use-backup'],
			keys: values.keys == null ? null : values.keys.split(',').map((value) => value.trim()).filter(Boolean),
		});
		return;
	}

	if (command === 'verify') {
		const values = parseCommon(rest, {
			channel: { type: 'string' },
			'require-version-match': { type: 'boolean', default: false },
			'base-ref': { type: 'string' },
			'check-dev': { type: 'boolean', default: false },
			file: { type: 'string' },
		});
		if (values.channel !== 'stable' && values.channel !== 'dev') throw new Error('--channel=stable|dev を指定してください');
		verifyRelease({
			cwd,
			channel: values.channel,
			requireVersionMatch: values['require-version-match'],
			baseRef: values['base-ref'] ?? null,
			checkDev: values['check-dev'],
			file: values.file ?? null,
		});
		return;
	}

	throw new Error(`不明なコマンドです: ${command}`);
}

if (process.argv[1] != null && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	main().catch((error) => {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	});
}
