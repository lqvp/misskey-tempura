/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { PassThrough } from 'node:stream';
import { after, before, test } from 'node:test';
import {
	assertGitPreconditions,
	prepareRelease,
	refreshRelease,
	signRelease,
	verifyRelease,
} from './tempura-release.mjs';
import {
	decryptPrivateKey,
	EncryptedFileKeyProvider,
	encryptPrivateKey,
	getKeyFilePath,
	readKeyFile,
	writeKeyFile,
} from './tempura-release-keyfile.mjs';
import { generateReleaseKey } from './tempura-release-keygen.mjs';
import { readHiddenLine, readPassphrase } from './tempura-release-prompt.mjs';
import { RELEASE_MANIFEST_MAX_RELEASES, serializeReleasePayload, verifySignedReleaseManifest } from '../packages/backend/src/core/TempuraReleaseManifest.ts';

const PASSPHRASE = 'correct horse battery staple';
const NOW = new Date('2026-12-27T14:00:00.000Z');

let keyDir;
let registry;
let keys;

function makeTempRepo(version = '2026.12.0-tempura-2.0.33-dev', releaseJsonVersion = '2026.12.0-tempura-2.0.32') {
	const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'tempura-release-test-'));
	fs.mkdirSync(path.join(cwd, 'packages/misskey-js'), { recursive: true });
	fs.mkdirSync(path.join(cwd, 'scripts'), { recursive: true });
	fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ name: 'misskey', version }, null, '\t') + '\n');
	fs.writeFileSync(path.join(cwd, 'packages/misskey-js/package.json'), JSON.stringify({ name: 'misskey-js', version }, null, '\t') + '\n');
	fs.writeFileSync(path.join(cwd, 'scripts/tempura-release.json'), JSON.stringify({ version: releaseJsonVersion }, null, '\t') + '\n');
	return cwd;
}

function readJson(filePath) {
	return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function readManifest(cwd, channel) {
	const fileName = channel === 'stable' ? 'tempura-release-manifest-stable.json' : 'tempura-release-manifest-dev.json';
	return readJson(path.join(cwd, 'scripts', fileName));
}

function payloadOf(envelope) {
	return JSON.parse(envelope.payload);
}

function signedEnvelope(payload, signers) {
	const serialized = serializeReleasePayload(payload);
	const message = Buffer.from(`misskey-tempura-release-manifest-v2\n${serialized}`, 'utf8');
	return {
		schemaVersion: 2,
		payload: serialized,
		signatures: signers.map((signer) => ({
			keyId: signer.keyId,
			alg: signer.alg,
			sig: crypto.sign(null, message, crypto.createPrivateKey({
				key: decryptPrivateKey(readKeyFile(getKeyFilePath(signer.keyId, keyDir)), PASSPHRASE),
				format: 'der',
				type: 'pkcs8',
			})).toString('base64'),
		})),
	};
}

before(async () => {
	keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tempura-release-keys-'));
	const ml = generateReleaseKey({ family: 'ml-dsa', role: 'main', generation: '2026', passphrase: PASSPHRASE, keyDir });
	const slh = generateReleaseKey({ family: 'slh-dsa', role: 'main', generation: '2026', passphrase: PASSPHRASE, keyDir });
	keys = [ml, slh];
	registry = Object.fromEntries(keys.map((key) => [key.keyId, key.registryEntry]));
});

after(() => {
	fs.rmSync(keyDir, { recursive: true, force: true });
});

test('key files round-trip, reject wrong passphrases, and detect AAD tampering', () => {
	const pair = crypto.generateKeyPairSync('ml-dsa-87', {
		publicKeyEncoding: { type: 'spki', format: 'der' },
		privateKeyEncoding: { type: 'pkcs8', format: 'der' },
	});
	const keyFile = encryptPrivateKey({
		keyId: 'mldsa87-main-2026',
		alg: 'ml-dsa-87',
		privateKeyDer: pair.privateKey,
		passphrase: PASSPHRASE,
	});
	assert.deepEqual(decryptPrivateKey(keyFile, PASSPHRASE), pair.privateKey);
	assert.throws(() => decryptPrivateKey(keyFile, 'wrong wrong wrong wrong wrong'), /unable to authenticate|bad decrypt/i);
	assert.throws(() => decryptPrivateKey({ ...keyFile, keyId: 'mldsa87-main-2027' }, PASSPHRASE), /unable to authenticate|bad decrypt/i);

	const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tempura-release-keyfile-'));
	const filePath = path.join(tempDir, 'key.json');
	writeKeyFile(filePath, keyFile);
	assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);
	assert.deepEqual(readKeyFile(filePath), keyFile);
	fs.rmSync(tempDir, { recursive: true, force: true });
});

test('unencrypted key files round-trip without a passphrase', () => {
	const pair = crypto.generateKeyPairSync('ml-dsa-87', {
		publicKeyEncoding: { type: 'spki', format: 'der' },
		privateKeyEncoding: { type: 'pkcs8', format: 'der' },
	});
	const keyFile = encryptPrivateKey({
		keyId: 'mldsa87-main-2099',
		alg: 'ml-dsa-87',
		privateKeyDer: pair.privateKey,
		passphrase: null,
	});
	assert.equal(keyFile.kdf, 'none');
	assert.equal(keyFile.cipher, 'none');
	assert.deepEqual(decryptPrivateKey(keyFile, null), pair.privateKey);
});

test('keygen can write an unencrypted key and the provider skips the passphrase prompt', async (t) => {
	const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tempura-release-unencrypted-'));
	t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));
	const key = generateReleaseKey({
		family: 'ml-dsa',
		role: 'main',
		generation: '2099',
		passphrase: null,
		keyDir: tempDir,
	});
	const file = readKeyFile(getKeyFilePath(key.keyId, tempDir));
	assert.equal(file.kdf, 'none');
	let prompted = false;
	const provider = new EncryptedFileKeyProvider({
		keyDir: tempDir,
		readPassphrase: async () => {
			prompted = true;
			throw new Error('should not prompt');
		},
	});
	const privateKey = await provider.getPrivateKey(key.keyId);
	assert.equal(prompted, false);
	const publicDer = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
	assert.equal(publicDer.toString('base64'), key.registryEntry.publicKeySpkiBase64);
});

test('keygen writes a private key file and a registry entry', () => {
	const key = keys[0];
	const file = readKeyFile(getKeyFilePath(key.keyId, keyDir));
	assert.equal(file.alg, 'ml-dsa-87');
	assert.equal(key.registryEntry.spkiSha256.length, 64);
	const privateDer = decryptPrivateKey(file, PASSPHRASE);
	const privateKey = crypto.createPrivateKey({ key: privateDer, format: 'der', type: 'pkcs8' });
	const publicDer = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
	assert.equal(publicDer.toString('base64'), key.registryEntry.publicKeySpkiBase64);
});

test('hidden prompt reads without echoing the input', async () => {
	const input = new PassThrough();
	input.isTTY = true;
	input.setRawMode = () => {};
	let outputText = '';
	const output = { write: (chunk) => { outputText += chunk; } };
	const pending = readHiddenLine('prompt: ', { input, output });
	input.write('secret\r');
	await assert.doesNotReject(pending);
	const value = await pending;
	assert.equal(value, 'secret');
	assert.match(outputText, /prompt: /);
	assert.match(outputText, /\*{6}/);
	assert.doesNotMatch(outputText, /secret/);
});

test('passphrase prompt confirms matching input', async () => {
	const input = new PassThrough();
	input.isTTY = true;
	input.setRawMode = () => {};
	const output = { write: () => {} };
	const pending = readPassphrase({ confirm: true, input, output });
	input.write(`${PASSPHRASE}\r`);
	await new Promise((resolve) => setImmediate(resolve));
	input.write(`${PASSPHRASE}\r`);
	await assert.doesNotReject(pending);
	assert.equal(await pending, PASSPHRASE);
});

test('prepare stable updates both manifests and package versions', (t) => {
	const cwd = makeTempRepo();
	t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));

	const result = prepareRelease({ cwd, channel: 'stable', now: NOW, allowNew: true });

	assert.equal(result.resolved?.nextFull, '2026.12.0-tempura-2.0.33');
	assert.equal(readJson(path.join(cwd, 'package.json')).version, '2026.12.0-tempura-2.0.33');
	assert.equal(readJson(path.join(cwd, 'packages/misskey-js/package.json')).version, '2026.12.0-tempura-2.0.33');
	assert.equal(readJson(path.join(cwd, 'scripts/tempura-release.json')).version, '2026.12.0-tempura-2.0.33');

	const stable = readManifest(cwd, 'stable');
	const dev = readManifest(cwd, 'dev');
	assert.equal(stable.schemaVersion, 2);
	assert.deepEqual(stable.signatures, []);
	assert.deepEqual(dev.signatures, []);
	const stablePayload = payloadOf(stable);
	const devPayload = payloadOf(dev);
	assert.equal(stablePayload.channel, 'stable');
	assert.equal(devPayload.channel, 'dev');
	assert.deepEqual(stablePayload.releases.map((release) => release.version), ['2.0.33']);
	assert.deepEqual(devPayload.releases.map((release) => release.version), ['2.0.33']);
	assert.equal(stablePayload.sequence, 1);
	assert.equal(devPayload.sequence, 1);
	assert.equal((Date.parse(stablePayload.expiresAt) - Date.parse(stablePayload.issuedAt)) / (24 * 60 * 60 * 1000), 180);
	assert.equal((Date.parse(devPayload.expiresAt) - Date.parse(devPayload.issuedAt)) / (24 * 60 * 60 * 1000), 90);
});

test('prepare dev with --version updates package versions and dev manifest only', (t) => {
	const cwd = makeTempRepo('2026.12.0-tempura-2.0.34-dev');
	t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));

	prepareRelease({ cwd, channel: 'dev', version: '2.0.35-dev', now: NOW, allowNew: true });

	assert.equal(readJson(path.join(cwd, 'package.json')).version, '2026.12.0-tempura-2.0.35-dev');
	assert.equal(readJson(path.join(cwd, 'packages/misskey-js/package.json')).version, '2026.12.0-tempura-2.0.35-dev');
	assert.equal(readJson(path.join(cwd, 'scripts/tempura-release.json')).version, '2026.12.0-tempura-2.0.32');
	assert.equal(fs.existsSync(path.join(cwd, 'scripts/tempura-release-manifest-stable.json')), false);
	const devPayload = payloadOf(readManifest(cwd, 'dev'));
	assert.equal(devPayload.channel, 'dev');
	assert.deepEqual(devPayload.releases.map((release) => release.version), ['2.0.35-dev']);
});

test('prepare leaves package versions untouched when an existing manifest cannot be read', (t) => {
	const cwd = makeTempRepo();
	t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
	fs.writeFileSync(path.join(cwd, 'scripts/tempura-release-manifest-dev.json'), JSON.stringify({
		schemaVersion: 2,
		payload: 'not-json',
		signatures: [],
	}));

	assert.throws(() => prepareRelease({ cwd, channel: 'stable', now: NOW, allowNew: true }), /Unexpected token|JSON/);
	assert.equal(readJson(path.join(cwd, 'package.json')).version, '2026.12.0-tempura-2.0.33-dev');
});

test('prepare refuses to create a missing manifest without --allow-new', (t) => {
	const cwd = makeTempRepo();
	t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));

	assert.throws(() => prepareRelease({ cwd, channel: 'stable', now: NOW }), /--allow-new/);
	assert.equal(readJson(path.join(cwd, 'package.json')).version, '2026.12.0-tempura-2.0.33-dev');
});

test('refresh refuses a manifest whose release count exceeds the payload limit', (t) => {
	const cwd = makeTempRepo();
	t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
	const releases = Array.from({ length: RELEASE_MANIFEST_MAX_RELEASES + 1 }, (_, index) => {
		const version = `2.0.${index + 1}`;
		return {
			version,
			releaseUrl: `https://github.com/lqvp/misskey-tempura/releases/tag/v${version}`,
			prerelease: false,
		};
	});
	const payload = {
		schemaVersion: 2,
		channel: 'stable',
		sequence: 1,
		issuedAt: NOW.toISOString(),
		expiresAt: new Date(NOW.getTime() + 180 * 24 * 60 * 60 * 1000).toISOString(),
		releases,
		revokedKeyIds: [],
	};
	fs.writeFileSync(path.join(cwd, 'scripts/tempura-release-manifest-stable.json'), JSON.stringify({
		schemaVersion: 2,
		payload: serializeReleasePayload(payload),
		signatures: [],
	}, null, '\t') + '\n');

	assert.throws(() => refreshRelease({ cwd, channel: 'stable', now: NOW }), /上限を超えています/);
});

test('refresh keeps releases while advancing sequence and expiry', (t) => {
	const cwd = makeTempRepo();
	t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
	prepareRelease({ cwd, channel: 'stable', now: NOW, allowNew: true });
	const beforeStable = payloadOf(readManifest(cwd, 'stable'));

	refreshRelease({ cwd, channel: 'stable', now: new Date(NOW.getTime() + 60 * 60 * 1000) });

	const stable = payloadOf(readManifest(cwd, 'stable'));
	const dev = payloadOf(readManifest(cwd, 'dev'));
	assert.equal(stable.sequence, 2);
	assert.equal(dev.sequence, 2);
	assert.deepEqual(stable.releases, beforeStable.releases);
	assert.deepEqual(dev.releases, beforeStable.releases);
	assert.deepEqual(readManifest(cwd, 'stable').signatures, []);
	assert.notEqual(stable.expiresAt, beforeStable.expiresAt);
});

test('signing stable signs both manifests and verifies', async (t) => {
	const oldCi = process.env.CI;
	delete process.env.CI;
	t.after(() => {
		if (oldCi !== undefined) process.env.CI = oldCi;
	});
	const cwd = makeTempRepo();
	t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
	prepareRelease({ cwd, channel: 'stable', now: NOW, allowNew: true });
	const passphrases = [];
	const signed = await signRelease({
		cwd,
		channel: 'stable',
		keyDir,
		registry,
		now: NOW,
		readPassphraseFor: async ({ keyId }) => {
			passphrases.push(keyId);
			return PASSPHRASE;
		},
		readConfirmation: async (prompt) => prompt.replace(/ を入力してください: $/, ''),
	});
	assert.equal(signed.length, 2);
	assert.equal(passphrases.length, 2);
	for (const target of signed) {
		const envelope = readManifest(cwd, target.channel);
		const verification = verifySignedReleaseManifest(envelope, {
			channel: target.channel,
			nowMs: NOW.getTime(),
			registry,
			revokedKeyIds: new Set(),
		});
		assert.equal(verification.ok, true);
	}
	const verified = verifyRelease({ cwd, channel: 'stable', requireVersionMatch: true, checkDev: true, registry, nowMs: NOW.getTime() });
	assert.equal(verified.length, 2);
});

test('signing aborts without writing when confirmation is wrong', async (t) => {
	const oldCi = process.env.CI;
	delete process.env.CI;
	t.after(() => {
		if (oldCi !== undefined) process.env.CI = oldCi;
	});
	const cwd = makeTempRepo();
	t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
	prepareRelease({ cwd, channel: 'stable', now: NOW, allowNew: true });
	const before = readManifest(cwd, 'stable');

	await assert.rejects(() => signRelease({
		cwd,
		channel: 'stable',
		keyDir,
		registry,
		now: NOW,
		readPassphraseFor: async () => PASSPHRASE,
		readConfirmation: async () => 'WRONG',
	}), /確認文字列/);
	assert.deepEqual(readManifest(cwd, 'stable'), before);
});

test('verify rejects version mismatch and missing stable entry in dev manifest', (t) => {
	const cwd = makeTempRepo();
	t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
	prepareRelease({ cwd, channel: 'stable', now: NOW, allowNew: true });
	const stable = readManifest(cwd, 'stable');
	const dev = readManifest(cwd, 'dev');
	const stableEnvelope = signedEnvelope(payloadOf(stable), keys);
	const devEnvelope = signedEnvelope(payloadOf(dev), keys);
	fs.writeFileSync(path.join(cwd, 'scripts/tempura-release-manifest-stable.json'), JSON.stringify(stableEnvelope, null, '\t') + '\n');
	fs.writeFileSync(path.join(cwd, 'scripts/tempura-release-manifest-dev.json'), JSON.stringify(devEnvelope, null, '\t') + '\n');

	assert.doesNotThrow(() => verifyRelease({ cwd, channel: 'stable', requireVersionMatch: true, checkDev: true, registry, nowMs: NOW.getTime() }));
	fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ version: '2026.12.0-tempura-2.0.34' }, null, '\t') + '\n');
	assert.throws(() => verifyRelease({ cwd, channel: 'stable', requireVersionMatch: true, registry, nowMs: NOW.getTime() }), /package.json のバージョン/);
});

test('verify --base-ref verifies the base manifest signature', (t) => {
	const cwd = makeTempRepo();
	t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
	execFileSync('git', ['init', '-q'], { cwd });
	execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd });
	execFileSync('git', ['config', 'user.name', 'Test'], { cwd });
	prepareRelease({ cwd, channel: 'stable', now: NOW, allowNew: true });
	const stablePath = path.join(cwd, 'scripts/tempura-release-manifest-stable.json');
	const devPath = path.join(cwd, 'scripts/tempura-release-manifest-dev.json');
	const baseStable = signedEnvelope(payloadOf(readManifest(cwd, 'stable')), keys);
	const baseDev = signedEnvelope(payloadOf(readManifest(cwd, 'dev')), keys);
	fs.writeFileSync(stablePath, JSON.stringify(baseStable, null, '\t') + '\n');
	fs.writeFileSync(devPath, JSON.stringify(baseDev, null, '\t') + '\n');
	execFileSync('git', ['add', '.'], { cwd });
	execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd });

	const targetStable = signedEnvelope({
		...payloadOf(baseStable),
		sequence: 2,
		issuedAt: NOW.toISOString(),
		expiresAt: new Date(NOW.getTime() + 180 * 24 * 60 * 60 * 1000).toISOString(),
	}, keys);
	fs.writeFileSync(stablePath, JSON.stringify(targetStable, null, '\t') + '\n');
	assert.doesNotThrow(() => verifyRelease({ cwd, channel: 'stable', baseRef: 'HEAD', registry, nowMs: NOW.getTime() }));

	const unsignedBase = {
		schemaVersion: 2,
		payload: serializeReleasePayload(payloadOf(baseStable)),
		signatures: [],
	};
	fs.writeFileSync(stablePath, JSON.stringify(unsignedBase, null, '\t') + '\n');
	execFileSync('git', ['add', 'scripts/tempura-release-manifest-stable.json'], { cwd });
	execFileSync('git', ['commit', '-q', '-m', 'unsigned base'], { cwd });
	fs.writeFileSync(stablePath, JSON.stringify(targetStable, null, '\t') + '\n');
	assert.throws(() => verifyRelease({ cwd, channel: 'stable', baseRef: 'HEAD', registry, nowMs: NOW.getTime() }), /--base-ref のマニフェストを検証できません/);
});

test('verify --base-ref accepts a base manifest signed by keys retired in the current registry', (t) => {
	const cwd = makeTempRepo();
	t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
	execFileSync('git', ['init', '-q'], { cwd });
	execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd });
	execFileSync('git', ['config', 'user.name', 'Test'], { cwd });
	prepareRelease({ cwd, channel: 'stable', now: NOW, allowNew: true });
	const stablePath = path.join(cwd, 'scripts/tempura-release-manifest-stable.json');
	const devPath = path.join(cwd, 'scripts/tempura-release-manifest-dev.json');
	const baseStable = signedEnvelope(payloadOf(readManifest(cwd, 'stable')), [keys[0], keys[1]]);
	const baseDev = signedEnvelope(payloadOf(readManifest(cwd, 'dev')), [keys[0], keys[1]]);
	fs.writeFileSync(stablePath, JSON.stringify(baseStable, null, '\t') + '\n');
	fs.writeFileSync(devPath, JSON.stringify(baseDev, null, '\t') + '\n');
	execFileSync('git', ['add', '.'], { cwd });
	execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd });

	const mlBackup = generateReleaseKey({ family: 'ml-dsa', role: 'backup', generation: '2026', passphrase: PASSPHRASE, keyDir });
	const slhBackup = generateReleaseKey({ family: 'slh-dsa', role: 'backup', generation: '2026', passphrase: PASSPHRASE, keyDir });
	const targetStable = signedEnvelope({
		...payloadOf(baseStable),
		sequence: 2,
		issuedAt: NOW.toISOString(),
		expiresAt: new Date(NOW.getTime() + 180 * 24 * 60 * 60 * 1000).toISOString(),
	}, [mlBackup, slhBackup]);
	fs.writeFileSync(stablePath, JSON.stringify(targetStable, null, '\t') + '\n');
	const rotatedRegistry = {
		...registry,
		[mlBackup.keyId]: mlBackup.registryEntry,
		[slhBackup.keyId]: slhBackup.registryEntry,
		[keys[0].keyId]: { ...registry[keys[0].keyId], status: 'retired' },
		[keys[1].keyId]: { ...registry[keys[1].keyId], status: 'retired' },
	};
	assert.doesNotThrow(() => verifyRelease({
		cwd,
		channel: 'stable',
		baseRef: 'HEAD',
		registry: rotatedRegistry,
		nowMs: NOW.getTime(),
	}));
});

test('signing with an unencrypted key warns and does not prompt for a passphrase', async (t) => {
	const oldCi = process.env.CI;
	delete process.env.CI;
	const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tempura-release-plain-keys-'));
	const cwd = makeTempRepo();
	t.after(() => {
		if (oldCi !== undefined) process.env.CI = oldCi;
		fs.rmSync(keyDir, { recursive: true, force: true });
		fs.rmSync(cwd, { recursive: true, force: true });
	});
	const ml = generateReleaseKey({ family: 'ml-dsa', role: 'main', generation: '2099', passphrase: null, keyDir });
	const slh = generateReleaseKey({ family: 'slh-dsa', role: 'main', generation: '2099', passphrase: null, keyDir });
	const plainRegistry = {
		[ml.keyId]: ml.registryEntry,
		[slh.keyId]: slh.registryEntry,
	};
	prepareRelease({ cwd, channel: 'stable', now: NOW, allowNew: true });
	const warnings = [];
	const originalWarn = console.warn;
	console.warn = (message) => { warnings.push(String(message)); };
	t.after(() => { console.warn = originalWarn; });

	await signRelease({
		cwd,
		channel: 'stable',
		keyDir,
		registry: plainRegistry,
		now: NOW,
		readPassphraseFor: async () => { throw new Error('should not prompt'); },
		readConfirmation: async (prompt) => prompt.replace(/ を入力してください: $/, ''),
	});

	assert.ok(warnings.some((message) => message.includes('平文鍵')));
});

test('assertGitPreconditions requires a clean develop branch', (t) => {
	const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'tempura-release-git-'));
	t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
	execFileSync('git', ['init', '-q'], { cwd });
	execFileSync('git', ['checkout', '-q', '-b', 'develop'], { cwd });
	execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd });
	execFileSync('git', ['config', 'user.name', 'Test'], { cwd });
	fs.writeFileSync(path.join(cwd, 'package.json'), '{}\n');
	execFileSync('git', ['add', 'package.json'], { cwd });
	execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd });
	assert.doesNotThrow(() => assertGitPreconditions(cwd));
	fs.writeFileSync(path.join(cwd, 'dirty.txt'), 'dirty\n');
	assert.throws(() => assertGitPreconditions(cwd), /未コミット/);
});
