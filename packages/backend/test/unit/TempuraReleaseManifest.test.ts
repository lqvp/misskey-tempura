/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as crypto from 'node:crypto';
import { beforeAll, describe, expect, test } from 'vitest';
import {
	buildSigningMessage,
	computeSpkiSha256,
	getReleaseChannel,
	isAllowedReleaseUrl,
	payloadSha256,
	RELEASE_MANIFEST_MAX_PAYLOAD_BYTES,
	RELEASE_MANIFEST_MAX_SIGNATURES,
	selectLatestRelease,
	serializeReleasePayload,
	TRUSTED_RELEASE_KEYS,
	validateReleasePayload,
	validateTrustedReleaseKeys,
	verifySignedReleaseManifest,
	type ReleaseManifestEntry,
	type ReleaseManifestPayload,
	type SignedReleaseEnvelope,
	type SignedReleaseSignature,
	type TrustedReleaseKey,
} from '../../src/core/TempuraReleaseManifest.js';

type TestKey = {
	keyId: string;
	alg: 'ml-dsa-87' | 'slh-dsa-sha2-256s';
	status: 'active' | 'backup';
	privateKeyDer: Buffer;
	registry: TrustedReleaseKey;
};

const NOW = Date.parse('2026-12-27T14:00:00.000Z');
const ISSUED_AT = '2026-12-27T14:00:00.000Z';
const EXPIRES_AT = '2027-06-25T14:00:00.000Z';
const STABLE_VERSION = '2.0.33';
const DEV_VERSION = '2.0.34-dev';

let keys: TestKey[];
let registry: Record<string, TrustedReleaseKey>;

function generateKey(keyId: string, alg: TestKey['alg'], status: TestKey['status']): TestKey {
	const pair = alg === 'ml-dsa-87'
		? crypto.generateKeyPairSync('ml-dsa-87', {
			publicKeyEncoding: { type: 'spki', format: 'der' },
			privateKeyEncoding: { type: 'pkcs8', format: 'der' },
		})
		: crypto.generateKeyPairSync('slh-dsa-sha2-256s', {
			publicKeyEncoding: { type: 'spki', format: 'der' },
			privateKeyEncoding: { type: 'pkcs8', format: 'der' },
		});
	const spkiSha256 = computeSpkiSha256(pair.publicKey);
	return {
		keyId,
		alg,
		status,
		privateKeyDer: pair.privateKey,
		registry: {
			keyId,
			alg,
			status,
			spkiSha256,
			publicKeySpkiBase64: pair.publicKey.toString('base64'),
		},
	};
}

function makePayload(overrides: Partial<ReleaseManifestPayload> = {}): ReleaseManifestPayload {
	return {
		schemaVersion: 2,
		channel: 'stable',
		sequence: 1,
		issuedAt: ISSUED_AT,
		expiresAt: EXPIRES_AT,
		releases: [
			{
				version: STABLE_VERSION,
				releaseUrl: `https://github.com/lqvp/misskey-tempura/releases/tag/v${STABLE_VERSION}`,
				prerelease: false,
			},
		],
		revokedKeyIds: [],
		...overrides,
	};
}

function signPayload(payload: ReleaseManifestPayload, signers: TestKey[], options: { domainPrefix?: string; signatures?: SignedReleaseSignature[] } = {}): SignedReleaseEnvelope {
	const serialized = serializeReleasePayload(payload);
	const message = Buffer.from(`${options.domainPrefix ?? 'misskey-tempura-release-manifest-v2\n'}${serialized}`, 'utf8');
	const signatures = options.signatures ?? signers.map((signer) => {
		const privateKey = crypto.createPrivateKey({ key: signer.privateKeyDer, format: 'der', type: 'pkcs8' });
		return {
			keyId: signer.keyId,
			alg: signer.alg,
			sig: crypto.sign(null, message, privateKey).toString('base64'),
		};
	});
	return {
		schemaVersion: 2,
		payload: serialized,
		signatures,
	};
}

function verify(envelope: unknown, options: { channel?: 'stable' | 'dev'; nowMs?: number; revokedKeyIds?: Set<string> } = {}) {
	return verifySignedReleaseManifest(envelope, {
		channel: options.channel ?? 'stable',
		nowMs: options.nowMs ?? NOW,
		registry,
		revokedKeyIds: options.revokedKeyIds ?? new Set(),
	});
}

beforeAll(() => {
	keys = [
		generateKey('mldsa87-main-2026', 'ml-dsa-87', 'active'),
		generateKey('mldsa87-backup-2026', 'ml-dsa-87', 'backup'),
		generateKey('slhdsa256-main-2026', 'slh-dsa-sha2-256s', 'active'),
		generateKey('slhdsa256-backup-2026', 'slh-dsa-sha2-256s', 'backup'),
	];
	registry = Object.fromEntries(keys.map((key) => [key.keyId, key.registry]));
});

describe('TempuraReleaseManifest', () => {
	test('trusted registry requires usable keys in both families', () => {
		expect(validateTrustedReleaseKeys({})).toEqual(['no usable ml-dsa key', 'no usable slh-dsa key']);
		expect(validateTrustedReleaseKeys(registry)).toEqual([]);
		expect(validateTrustedReleaseKeys(TRUSTED_RELEASE_KEYS)).toEqual([]);
	});

	test('validates a signed stable manifest with one key per family', () => {
		const envelope = signPayload(makePayload(), [keys[0], keys[2]]);
		const result = verify(envelope);

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.payload.channel).toBe('stable');
		expect(result.payload.releases[0]?.version).toBe(STABLE_VERSION);
		expect(result.payloadSha256).toBe(payloadSha256(envelope.payload));
		expect(result.validFamilies).toEqual(['ml-dsa', 'slh-dsa']);
	});

	test('accepts a dev manifest with prereleases and selects latest per channel', () => {
		const releases: ReleaseManifestEntry[] = [
			{
				version: STABLE_VERSION,
				releaseUrl: `https://github.com/lqvp/misskey-tempura/releases/tag/v${STABLE_VERSION}`,
				prerelease: false,
			},
			{
				version: DEV_VERSION,
				releaseUrl: `https://github.com/lqvp/misskey-tempura/releases/tag/v${DEV_VERSION}`,
				prerelease: true,
			},
		];
		const envelope = signPayload(makePayload({ channel: 'dev', releases }), [keys[0], keys[2]]);
		const result = verify(envelope, { channel: 'dev' });

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(selectLatestRelease(result.payload.releases, false)?.version).toBe(STABLE_VERSION);
		expect(selectLatestRelease(result.payload.releases, true)?.version).toBe(DEV_VERSION);
		expect(getReleaseChannel(DEV_VERSION)).toBe('dev');
		expect(getReleaseChannel(STABLE_VERSION)).toBe('stable');
	});

	test('rejects a stable manifest containing a prerelease', () => {
		const releases: ReleaseManifestEntry[] = [
			{
				version: STABLE_VERSION,
				releaseUrl: `https://github.com/lqvp/misskey-tempura/releases/tag/v${STABLE_VERSION}`,
				prerelease: false,
			},
			{
				version: DEV_VERSION,
				releaseUrl: `https://github.com/lqvp/misskey-tempura/releases/tag/v${DEV_VERSION}`,
				prerelease: true,
			},
		];
		const envelope = signPayload(makePayload({ channel: 'stable', releases }), [keys[0], keys[2]]);
		expect(verify(envelope)).toMatchObject({ ok: false, error: 'bad_release' });
	});

	test('accepts backup keys and ignores invalid duplicate signatures', () => {
		const envelope = signPayload(makePayload(), [keys[0], keys[1], keys[2]]);
		envelope.signatures.push({
			keyId: keys[0].keyId,
			alg: keys[0].alg,
			sig: Buffer.alloc(4627).toString('base64'),
		});
		const result = verify(envelope);

		expect(result.ok).toBe(true);
	});

	test('rejects an invalid extra signature when the family already has a valid signature', () => {
		const envelope = signPayload(makePayload(), [keys[0], keys[2]]);
		envelope.signatures.push({
			keyId: keys[1].keyId,
			alg: keys[1].alg,
			sig: Buffer.alloc(4627).toString('base64'),
		});
		expect(verify(envelope)).toMatchObject({ ok: false, error: 'bad_signature' });
	});

	test('rejects a missing family', () => {
		const envelope = signPayload(makePayload(), [keys[0], keys[1]]);
		expect(verify(envelope)).toMatchObject({ ok: false, error: 'missing_family' });
	});

	test('rejects unknown, retired, mismatched, and malformed signatures', () => {
		const payload = makePayload();
		const valid = signPayload(payload, [keys[0], keys[2]]);

		const unknown = { ...valid, signatures: [valid.signatures[0], { ...valid.signatures[1], keyId: 'unknown' }] };
		expect(verify(unknown)).toMatchObject({ ok: false, error: 'unknown_key' });

		const retiredRegistry = {
			...registry,
			[keys[0].keyId]: { ...keys[0].registry, status: 'retired' as const },
		};
		const retired = verifySignedReleaseManifest(valid, {
			channel: 'stable',
			nowMs: NOW,
			registry: retiredRegistry,
			revokedKeyIds: new Set(),
		});
		expect(retired).toMatchObject({ ok: false, error: 'key_not_usable' });

		const mismatch = { ...valid, signatures: [valid.signatures[0], { ...valid.signatures[1], alg: 'unknown-alg' }] };
		expect(verify(mismatch)).toMatchObject({ ok: false, error: 'malformed_signature' });

		const algMismatch = { ...valid, signatures: [valid.signatures[0], { ...valid.signatures[1], keyId: keys[0].keyId }] };
		expect(verify(algMismatch)).toMatchObject({ ok: false, error: 'alg_mismatch' });

		const malformed = { ...valid, signatures: [valid.signatures[0], { ...valid.signatures[1], sig: 'not base64!' }] };
		expect(verify(malformed)).toMatchObject({ ok: false, error: 'malformed_signature' });
	});

	test('rejects tampering and wrong signature lengths', () => {
		const envelope = signPayload(makePayload(), [keys[0], keys[2]]);
		const tampered = { ...envelope, payload: `${envelope.payload} ` };
		expect(verify(tampered)).toMatchObject({ ok: false, error: 'bad_signature' });

		const shortSig = {
			...envelope,
			signatures: [envelope.signatures[0], { ...envelope.signatures[1], sig: Buffer.alloc(1).toString('base64') }],
		};
		expect(verify(shortSig)).toMatchObject({ ok: false, error: 'bad_signature_length' });
	});

	test('rejects a payload larger than 32 KiB', () => {
		const envelope = signPayload(makePayload(), [keys[0], keys[2]]);
		envelope.payload = `${envelope.payload}${' '.repeat(RELEASE_MANIFEST_MAX_PAYLOAD_BYTES)}`;
		expect(verify(envelope)).toMatchObject({ ok: false, error: 'payload_too_large' });
	});

	test('rejects v1 domain separation', () => {
		const envelope = signPayload(makePayload(), [keys[0], keys[2]], { domainPrefix: 'misskey-tempura-release-manifest-v1\n' });
		expect(verify(envelope)).toMatchObject({ ok: false, error: 'bad_signature' });
	});

	test('rejects signature counts and per-family duplicate keys', () => {
		const envelope = signPayload(makePayload(), [keys[0], keys[2]]);
		expect(verify({ ...envelope, signatures: [] })).toMatchObject({ ok: false, error: 'signature_count' });
		expect(verify({ ...envelope, signatures: [envelope.signatures[0]] })).toMatchObject({ ok: false, error: 'signature_count' });

		const tooMany = Array.from({ length: RELEASE_MANIFEST_MAX_SIGNATURES + 1 }, () => envelope.signatures[0]);
		expect(verify({ ...envelope, signatures: tooMany })).toMatchObject({ ok: false, error: 'signature_count' });

		const fourMl = [keys[0], keys[1], { ...keys[0], keyId: 'mldsa87-main-2027' }, { ...keys[1], keyId: 'mldsa87-main-2028' }].map((key) => ({
			keyId: key.keyId,
			alg: key.alg,
			sig: envelope.signatures[0].sig,
		}));
		expect(verify({ ...envelope, signatures: fourMl })).toMatchObject({ ok: false, error: 'signature_count' });
	});

	test('rejects payload schema, channel, sequence, and time errors', () => {
		const options = { channel: 'stable' as const, nowMs: NOW, registry, revokedKeyIds: new Set<string>() };
		expect(validateReleasePayload({ ...makePayload(), schemaVersion: 3 }, options)).toMatchObject({ ok: false, error: 'unsupported_schema' });
		expect(validateReleasePayload(makePayload({ channel: 'dev' }), options)).toMatchObject({ ok: false, error: 'bad_channel' });
		expect(validateReleasePayload(makePayload({ sequence: 0 }), options)).toMatchObject({ ok: false, error: 'bad_sequence' });
		expect(validateReleasePayload(makePayload({ issuedAt: 'not-a-date' }), options)).toMatchObject({ ok: false, error: 'bad_time' });
		expect(validateReleasePayload(makePayload({ issuedAt: EXPIRES_AT, expiresAt: ISSUED_AT }), options)).toMatchObject({ ok: false, error: 'bad_time' });
		expect(validateReleasePayload(makePayload({ expiresAt: '2028-02-01T00:00:00.000Z' }), options)).toMatchObject({ ok: false, error: 'bad_time' });
		expect(validateReleasePayload(makePayload({ issuedAt: '2026-12-29T00:00:00.000Z' }), options)).toMatchObject({ ok: false, error: 'not_yet_valid' });
		expect(validateReleasePayload(makePayload(), { ...options, nowMs: Date.parse('2027-06-26T00:00:00.000Z') })).toMatchObject({ ok: false, error: 'expired' });
	});

	test('rejects invalid release lists and URLs', () => {
		const options = { channel: 'stable' as const, nowMs: NOW, registry, revokedKeyIds: new Set<string>() };
		expect(validateReleasePayload(makePayload({ releases: [] }), options)).toMatchObject({ ok: false, error: 'bad_release' });
		expect(validateReleasePayload(makePayload({
			releases: Array.from({ length: 51 }, (_, i) => ({
				version: `2.0.${i}`,
				releaseUrl: `https://github.com/lqvp/misskey-tempura/releases/tag/v2.0.${i}`,
				prerelease: false,
			})),
		}), options)).toMatchObject({ ok: false, error: 'bad_release' });

		const duplicate = makePayload({
			releases: [
				{ version: STABLE_VERSION, releaseUrl: `https://github.com/lqvp/misskey-tempura/releases/tag/v${STABLE_VERSION}`, prerelease: false },
				{ version: STABLE_VERSION, releaseUrl: `https://github.com/lqvp/misskey-tempura/releases/tag/v${STABLE_VERSION}`, prerelease: false },
			],
		});
		expect(validateReleasePayload(duplicate, options)).toMatchObject({ ok: false, error: 'bad_release' });
		expect(validateReleasePayload(makePayload({
			releases: [{ version: DEV_VERSION, releaseUrl: `https://github.com/lqvp/misskey-tempura/releases/tag/v${DEV_VERSION}`, prerelease: false }],
		}), options)).toMatchObject({ ok: false, error: 'bad_release' });
	});

	test('validates release URLs strictly', () => {
		const valid = `https://github.com/lqvp/misskey-tempura/releases/tag/v${STABLE_VERSION}`;
		expect(isAllowedReleaseUrl(valid, STABLE_VERSION)).toBe(true);
		expect(isAllowedReleaseUrl(`http://github.com/lqvp/misskey-tempura/releases/tag/v${STABLE_VERSION}`, STABLE_VERSION)).toBe(false);
		expect(isAllowedReleaseUrl(`https://user@github.com/lqvp/misskey-tempura/releases/tag/v${STABLE_VERSION}`, STABLE_VERSION)).toBe(false);
		expect(isAllowedReleaseUrl(`https://github.com.evil.example/lqvp/misskey-tempura/releases/tag/v${STABLE_VERSION}`, STABLE_VERSION)).toBe(false);
		expect(isAllowedReleaseUrl(`https://github.com/lqvp/misskey-tempura/releases/tag/v${STABLE_VERSION}?x=1`, STABLE_VERSION)).toBe(false);
		expect(isAllowedReleaseUrl(`https://github.com/lqvp/misskey-tempura/releases/tag/v${STABLE_VERSION}#x`, STABLE_VERSION)).toBe(false);
		expect(isAllowedReleaseUrl(`https://github.com/lqvp/misskey-tempura/releases/tag/v${STABLE_VERSION}%2f`, STABLE_VERSION)).toBe(false);
		expect(isAllowedReleaseUrl(`https://github.com/lqvp/misskey-tempura/releases/tag/v2.0.34`, STABLE_VERSION)).toBe(false);
	});

	test('validates revocation lists and keeps at least one key per family', () => {
		const options = { channel: 'stable' as const, nowMs: NOW, registry, revokedKeyIds: new Set<string>() };
		expect(validateReleasePayload(makePayload({ revokedKeyIds: ['b', 'a'] }), options)).toMatchObject({ ok: false, error: 'bad_revocation' });
		expect(validateReleasePayload(makePayload({ revokedKeyIds: ['a', 'a'] }), options)).toMatchObject({ ok: false, error: 'bad_revocation' });
		expect(validateReleasePayload(makePayload({ revokedKeyIds: Array.from({ length: 33 }, (_, i) => `k${i}`) }), options)).toMatchObject({ ok: false, error: 'bad_revocation' });
		expect(validateReleasePayload(makePayload({
			revokedKeyIds: keys.map((key) => key.keyId).sort(),
		}), options)).toMatchObject({ ok: false, error: 'bad_revocation' });
	});

	test('validates registry key metadata', () => {
		const badHash = {
			...registry,
			[keys[0].keyId]: { ...keys[0].registry, spkiSha256: '0'.repeat(64) },
		};
		expect(validateTrustedReleaseKeys(badHash)).toEqual([`${keys[0].keyId}: spkiSha256 mismatch for ${keys[0].keyId}`]);
	});

	test('serializes payload in canonical order', () => {
		const payload = makePayload({
			releases: [
				{ version: DEV_VERSION, releaseUrl: `https://github.com/lqvp/misskey-tempura/releases/tag/v${DEV_VERSION}`, prerelease: true },
				{ version: STABLE_VERSION, releaseUrl: `https://github.com/lqvp/misskey-tempura/releases/tag/v${STABLE_VERSION}`, prerelease: false },
			],
			revokedKeyIds: ['z', 'a'],
		});
		const serialized = serializeReleasePayload(payload);
		const parsed = JSON.parse(serialized) as ReleaseManifestPayload;
		expect(parsed.releases.map((release) => release.version)).toEqual([STABLE_VERSION, DEV_VERSION]);
		expect(parsed.revokedKeyIds).toEqual(['a', 'z']);
		expect(serialized).toBe(serializeReleasePayload(parsed));
	});

	test('builds the v2 signing message', () => {
		expect(buildSigningMessage('{}').toString('utf8')).toBe('misskey-tempura-release-manifest-v2\n{}');
	});
});
