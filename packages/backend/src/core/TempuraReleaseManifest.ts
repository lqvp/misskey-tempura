/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as crypto from 'node:crypto';
import semver from 'semver';

export const RELEASE_MANIFEST_DOMAIN_PREFIX = 'misskey-tempura-release-manifest-v2\n';
export const RELEASE_MANIFEST_MAX_PAYLOAD_BYTES = 32 * 1024;
export const RELEASE_MANIFEST_MAX_SIGNATURES = 6;
export const RELEASE_MANIFEST_MAX_SIGNATURES_PER_FAMILY = 3;
export const RELEASE_MANIFEST_MAX_RELEASES = 50;
export const RELEASE_MANIFEST_MAX_REVOKED_KEY_IDS = 32;
export const RELEASE_MANIFEST_MAX_VALIDITY_DAYS = 400;
export const RELEASE_MANIFEST_FUTURE_TOLERANCE_MS = 24 * 60 * 60 * 1000;

export type ReleaseChannel = 'stable' | 'dev';
// v2 の固定レジストリは SLH-DSA-SHA2-256s のみを信頼する。128s は型の互換/将来用で、
// TRUSTED_RELEASE_KEYS には登録しない。
export type ReleaseSignatureAlgorithm = 'ml-dsa-87' | 'slh-dsa-sha2-256s' | 'slh-dsa-sha2-128s';
export type ReleaseKeyFamily = 'ml-dsa' | 'slh-dsa';
export type ReleaseKeyStatus = 'active' | 'backup' | 'retired';

export const RELEASE_SIGNATURE_BYTES: Record<ReleaseSignatureAlgorithm, number> = {
	'ml-dsa-87': 4627,
	'slh-dsa-sha2-256s': 29792,
	'slh-dsa-sha2-128s': 7856,
};

export const RELEASE_SIGNATURE_FAMILY: Record<ReleaseSignatureAlgorithm, ReleaseKeyFamily> = {
	'ml-dsa-87': 'ml-dsa',
	'slh-dsa-sha2-256s': 'slh-dsa',
	'slh-dsa-sha2-128s': 'slh-dsa',
};

export const RELEASE_MANIFEST_ERRORS = {
	malformed_envelope: 'malformed_envelope',
	unsupported_schema: 'unsupported_schema',
	payload_too_large: 'payload_too_large',
	signature_count: 'signature_count',
	malformed_signature: 'malformed_signature',
	unknown_key: 'unknown_key',
	key_not_usable: 'key_not_usable',
	alg_mismatch: 'alg_mismatch',
	bad_signature_length: 'bad_signature_length',
	bad_signature: 'bad_signature',
	missing_family: 'missing_family',
	malformed_payload: 'malformed_payload',
	bad_channel: 'bad_channel',
	bad_sequence: 'bad_sequence',
	bad_time: 'bad_time',
	expired: 'expired',
	not_yet_valid: 'not_yet_valid',
	bad_release: 'bad_release',
	bad_release_url: 'bad_release_url',
	bad_revocation: 'bad_revocation',
	rollback: 'rollback',
	split_view: 'split_view',
	no_release: 'no_release',
	all_mirrors_failed: 'all_mirrors_failed',
} as const;

export type ReleaseManifestError = typeof RELEASE_MANIFEST_ERRORS[keyof typeof RELEASE_MANIFEST_ERRORS];

export type SignedReleaseSignature = {
	keyId: string;
	alg: ReleaseSignatureAlgorithm;
	sig: string;
};

export type SignedReleaseEnvelope = {
	schemaVersion: 2;
	payload: string;
	signatures: SignedReleaseSignature[];
};

export type ReleaseManifestEntry = {
	version: string;
	releaseUrl: string;
	prerelease: boolean;
};

export type ReleaseManifestPayload = {
	schemaVersion: 2;
	channel: ReleaseChannel;
	sequence: number;
	issuedAt: string;
	expiresAt: string;
	releases: ReleaseManifestEntry[];
	revokedKeyIds: string[];
};

export type StoredManifestMeta = {
	channel: ReleaseChannel;
	sequence: number;
	issuedAt: string;
	expiresAt: string;
	payloadSha256: string;
};

export type TrustedReleaseKey = {
	keyId: string;
	alg: ReleaseSignatureAlgorithm;
	status: ReleaseKeyStatus;
	spkiSha256: string;
	publicKeySpkiBase64: string;
};

export type TempuraReleaseInfo = ReleaseManifestEntry;

export const RELEASE_MANIFEST_PATHS: Record<ReleaseChannel, string> = {
	stable: 'scripts/tempura-release-manifest-stable.json',
	dev: 'scripts/tempura-release-manifest-dev.json',
};

export const RELEASE_MANIFEST_URLS: Record<ReleaseChannel, string[]> = {
	stable: [
		'https://raw.githubusercontent.com/lqvp/misskey-tempura/master/scripts/tempura-release-manifest-stable.json',
	],
	dev: [
		'https://raw.githubusercontent.com/lqvp/misskey-tempura/develop/scripts/tempura-release-manifest-dev.json',
	],
};

export const TRUSTED_RELEASE_KEYS: Record<string, TrustedReleaseKey> = {
	"mldsa87-main-2026": {
		keyId: "mldsa87-main-2026",
		alg: "ml-dsa-87",
		status: "active",
		spkiSha256: "1f07633e6496d7495ea3a011400a09703ea72e9a9abeba99744305fa004c4b47",
		publicKeySpkiBase64: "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",
	},
	"mldsa87-backup-2026": {
		keyId: "mldsa87-backup-2026",
		alg: "ml-dsa-87",
		status: "backup",
		spkiSha256: "0cea55a26a21c6f46992b11d9ec7fb5d0611c33f2acec264108e95450d83ead8",
		publicKeySpkiBase64: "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",
	},
	"slhdsa256-main-2026": {
		keyId: "slhdsa256-main-2026",
		alg: "slh-dsa-sha2-256s",
		status: "active",
		spkiSha256: "4339b64653368990c2ecbc175300a9678f668fec7aa17259add04ac683bcad03",
		publicKeySpkiBase64: "MFAwCwYJYIZIAWUDBAMYA0EAvI+ASqJHlWnUR3Bi4arNoBBu8SOQAgUSBzzfcOwDx71HTM2zcFQCBNjA65A63PbAWcW3xloXRPcXa9+wKh0IUA==",
	},
	"slhdsa256-backup-2026": {
		keyId: "slhdsa256-backup-2026",
		alg: "slh-dsa-sha2-256s",
		status: "backup",
		spkiSha256: "36095a63d867628159401eac2802f123b0620f6451a67d8c7e8a9adcc41a791c",
		publicKeySpkiBase64: "MFAwCwYJYIZIAWUDBAMYA0EAHVNVqzKZgbM2SnzYhjWaxkJHfQ8ZKB1DzMQxvq7TulJONew7oXN//qFwpq6hNK/oidxcgmuzTnWgDRih/56ihg==",
	},
};

export type VerifySignedReleaseManifestOptions = {
	channel: ReleaseChannel;
	nowMs: number;
	registry: Record<string, TrustedReleaseKey>;
	revokedKeyIds: ReadonlySet<string>;
};

export type ValidateReleasePayloadOptions = {
	channel: ReleaseChannel;
	nowMs: number;
	registry: Record<string, TrustedReleaseKey>;
	revokedKeyIds: ReadonlySet<string>;
};

export type VerifySignedReleaseManifestSuccess = {
	ok: true;
	payload: ReleaseManifestPayload;
	payloadSha256: string;
	effectiveRevokedKeyIds: string[];
	validFamilies: ReleaseKeyFamily[];
};

export type ValidateReleasePayloadSuccess = {
	ok: true;
	payload: ReleaseManifestPayload;
	effectiveRevokedKeyIds: string[];
};

export type ReleaseManifestFailure = {
	ok: false;
	error: ReleaseManifestError;
	detail?: string;
};

export type VerifySignedReleaseManifestResult = VerifySignedReleaseManifestSuccess | ReleaseManifestFailure;
export type ValidateReleasePayloadResult = ValidateReleasePayloadSuccess | ReleaseManifestFailure;

const ISO_DATE_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const MAX_VALIDITY_MS = RELEASE_MANIFEST_MAX_VALIDITY_DAYS * 24 * 60 * 60 * 1000;
const RELEASE_MANIFEST_KEYS = ['schemaVersion', 'channel', 'sequence', 'issuedAt', 'expiresAt', 'releases', 'revokedKeyIds'] as const;
const RELEASE_ENTRY_KEYS = ['version', 'releaseUrl', 'prerelease'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
	const actual = Object.keys(value);
	if (actual.length !== keys.length) return false;
	return keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

export function buildSigningMessage(payload: string): Buffer {
	return Buffer.from(`${RELEASE_MANIFEST_DOMAIN_PREFIX}${payload}`, 'utf8');
}

export function payloadSha256(payload: string): string {
	return crypto.createHash('sha256').update(Buffer.from(payload, 'utf8')).digest('hex');
}

export function computeSpkiSha256(spkiDer: Buffer): string {
	return crypto.createHash('sha256').update(spkiDer).digest('hex');
}

export function extractTempuraVersion(version: string): string | null {
	const marker = '-tempura-';
	const markerIndex = version.indexOf(marker);
	if (markerIndex < 0) return null;
	return semver.valid(version.slice(markerIndex + marker.length));
}

export function getReleaseChannel(version: string): ReleaseChannel {
	return semver.prerelease(version) != null ? 'dev' : 'stable';
}

export function selectLatestRelease(releases: ReleaseManifestEntry[], includePrereleases: boolean): TempuraReleaseInfo | null {
	let latest: TempuraReleaseInfo | null = null;

	for (const release of releases) {
		if (!includePrereleases && release.prerelease) continue;
		if (latest == null || semver.gt(release.version, latest.version)) {
			latest = release;
		}
	}

	return latest;
}

export function isAllowedReleaseUrl(rawUrl: string, version: string): boolean {
	if (typeof rawUrl !== 'string' || typeof version !== 'string') return false;
	if (semver.valid(version) !== version) return false;
	if (rawUrl.includes('..') || /%(?:2e|2f)/i.test(rawUrl)) return false;
	if (rawUrl.includes('?') || rawUrl.includes('#')) return false;

	let url: URL;
	try {
		url = new URL(rawUrl);
	} catch {
		return false;
	}

	if (url.protocol !== 'https:') return false;
	if (url.username !== '' || url.password !== '') return false;
	if (url.host !== 'github.com') return false;
	if (url.pathname !== `/lqvp/misskey-tempura/releases/tag/v${version}`) return false;
	if (url.pathname.includes('..') || url.pathname.includes('//')) return false;
	if (url.search !== '' || url.hash !== '') return false;

	return true;
}

export function serializeReleasePayload(payload: ReleaseManifestPayload): string {
	const releases = [...payload.releases]
		.sort((a, b) => semver.compare(a.version, b.version))
		.map((release) => ({
			version: release.version,
			releaseUrl: release.releaseUrl,
			prerelease: release.prerelease,
		}));
	const revokedKeyIds = [...new Set(payload.revokedKeyIds)].sort();

	const normalized = {
		schemaVersion: 2,
		channel: payload.channel,
		sequence: payload.sequence,
		issuedAt: payload.issuedAt,
		expiresAt: payload.expiresAt,
		releases,
		revokedKeyIds,
	};

	return JSON.stringify(normalized);
}

export function getRetiredKeyIds(registry: Record<string, TrustedReleaseKey>): string[] {
	return Object.entries(registry)
		.filter(([, key]) => key.status === 'retired')
		.map(([keyId]) => keyId)
		.sort();
}

function validateRegistryKey(key: TrustedReleaseKey): { keyObject: crypto.KeyObject } | ReleaseManifestFailure {
	if (typeof key.publicKeySpkiBase64 !== 'string' || key.publicKeySpkiBase64.length === 0) {
		return { ok: false, error: 'alg_mismatch', detail: `empty public key for ${key.keyId}` };
	}

	let spkiDer: Buffer;
	try {
		spkiDer = Buffer.from(key.publicKeySpkiBase64, 'base64');
	} catch {
		return { ok: false, error: 'alg_mismatch', detail: `invalid base64 public key for ${key.keyId}` };
	}
	if (spkiDer.length === 0 || spkiDer.toString('base64') !== key.publicKeySpkiBase64) {
		return { ok: false, error: 'alg_mismatch', detail: `non-canonical base64 public key for ${key.keyId}` };
	}
	if (computeSpkiSha256(spkiDer) !== key.spkiSha256) {
		return { ok: false, error: 'alg_mismatch', detail: `spkiSha256 mismatch for ${key.keyId}` };
	}

	try {
		const keyObject = crypto.createPublicKey({ key: spkiDer, format: 'der', type: 'spki' });
		if (keyObject.asymmetricKeyType !== key.alg) {
			return { ok: false, error: 'alg_mismatch', detail: `key type mismatch for ${key.keyId}` };
		}
		return { keyObject };
	} catch {
		return { ok: false, error: 'alg_mismatch', detail: `cannot create public key for ${key.keyId}` };
	}
}

export function validateTrustedReleaseKeys(registry: Record<string, TrustedReleaseKey>): string[] {
	const errors: string[] = [];

	for (const [keyId, key] of Object.entries(registry)) {
		if (key.keyId !== keyId) {
			errors.push(`${keyId}: keyId field does not match registry key`);
			continue;
		}
		if (key.status === 'retired') continue;
		if (key.status !== 'active' && key.status !== 'backup') {
			errors.push(`${keyId}: unknown status`);
			continue;
		}
		if (RELEASE_SIGNATURE_FAMILY[key.alg] == null) {
			errors.push(`${keyId}: unknown algorithm`);
			continue;
		}
		const result = validateRegistryKey(key);
		if ('ok' in result) errors.push(`${keyId}: ${result.detail ?? result.error}`);
	}

	for (const family of ['ml-dsa', 'slh-dsa'] as const) {
		const hasUsableKey = Object.values(registry).some((key) =>
			RELEASE_SIGNATURE_FAMILY[key.alg] === family &&
			(key.status === 'active' || key.status === 'backup'));
		if (!hasUsableKey) errors.push(`no usable ${family} key`);
	}

	return errors;
}

function parseIsoDateTime(value: unknown): number | null {
	if (typeof value !== 'string' || !ISO_DATE_TIME_PATTERN.test(value)) return null;
	const ms = Date.parse(value);
	if (!Number.isFinite(ms)) return null;
	if (new Date(ms).toISOString() !== value) return null;
	return ms;
}

function validateRevokedKeyIds(value: unknown): string[] | null {
	if (!Array.isArray(value)) return null;
	if (value.length > RELEASE_MANIFEST_MAX_REVOKED_KEY_IDS) return null;
	if (!value.every((id): id is string => typeof id === 'string' && id.length > 0)) return null;
	if (new Set(value).size !== value.length) return null;
	const sorted = [...value].sort();
	if (!value.every((id, index) => id === sorted[index])) return null;
	return value;
}

function validateReleases(value: unknown): ReleaseManifestEntry[] | ReleaseManifestFailure {
	if (!Array.isArray(value)) return { ok: false, error: 'bad_release' };
	if (value.length < 1 || value.length > RELEASE_MANIFEST_MAX_RELEASES) return { ok: false, error: 'bad_release' };

	const releases: ReleaseManifestEntry[] = [];
	const versions = new Set<string>();

	for (const entry of value) {
		if (!isRecord(entry) || !hasExactKeys(entry, RELEASE_ENTRY_KEYS)) return { ok: false, error: 'bad_release' };
		if (typeof entry.version !== 'string' || semver.valid(entry.version) !== entry.version) return { ok: false, error: 'bad_release' };
		if (typeof entry.releaseUrl !== 'string' || typeof entry.prerelease !== 'boolean') return { ok: false, error: 'bad_release' };
		if (entry.prerelease !== (semver.prerelease(entry.version) != null)) return { ok: false, error: 'bad_release' };
		if (versions.has(entry.version)) return { ok: false, error: 'bad_release' };
		versions.add(entry.version);
		if (!isAllowedReleaseUrl(entry.releaseUrl, entry.version)) return { ok: false, error: 'bad_release_url' };
		releases.push({ version: entry.version, releaseUrl: entry.releaseUrl, prerelease: entry.prerelease });
	}

	return releases;
}

function validatePayloadRevocation(
	payloadRevokedKeyIds: string[],
	registry: Record<string, TrustedReleaseKey>,
	revokedKeyIds: ReadonlySet<string>,
): string[] | null {
	const effective = new Set<string>([
		...revokedKeyIds,
		...getRetiredKeyIds(registry),
		...payloadRevokedKeyIds,
	]);

	for (const family of ['ml-dsa', 'slh-dsa'] as const) {
		const remaining = Object.values(registry).some((key) =>
			RELEASE_SIGNATURE_FAMILY[key.alg] === family &&
			(key.status === 'active' || key.status === 'backup') &&
			!effective.has(key.keyId));
		if (!remaining) return null;
	}

	if (effective.size > RELEASE_MANIFEST_MAX_REVOKED_KEY_IDS) return null;

	return [...effective].sort();
}

export function validateReleasePayload(payload: unknown, options: ValidateReleasePayloadOptions): ValidateReleasePayloadResult {
	if (!isRecord(payload) || !hasExactKeys(payload, RELEASE_MANIFEST_KEYS)) return { ok: false, error: 'malformed_payload' };
	if (payload.schemaVersion !== 2) return { ok: false, error: 'unsupported_schema' };
	const channel = payload.channel;
	if (channel !== options.channel) return { ok: false, error: 'bad_channel' };
	const sequence = payload.sequence;
	if (typeof sequence !== 'number' || !Number.isSafeInteger(sequence) || sequence < 1) {
		return { ok: false, error: 'bad_sequence' };
	}

	const issuedAt = payload.issuedAt;
	const expiresAt = payload.expiresAt;
	if (typeof issuedAt !== 'string' || typeof expiresAt !== 'string') return { ok: false, error: 'bad_time' };
	const issuedAtMs = parseIsoDateTime(issuedAt);
	const expiresAtMs = parseIsoDateTime(expiresAt);
	if (issuedAtMs == null || expiresAtMs == null) return { ok: false, error: 'bad_time' };
	if (issuedAtMs >= expiresAtMs) return { ok: false, error: 'bad_time' };
	if (expiresAtMs - issuedAtMs > MAX_VALIDITY_MS) return { ok: false, error: 'bad_time' };
	if (issuedAtMs > options.nowMs + RELEASE_MANIFEST_FUTURE_TOLERANCE_MS) return { ok: false, error: 'not_yet_valid' };
	if (options.nowMs > expiresAtMs) return { ok: false, error: 'expired' };

	const releases = validateReleases(payload.releases);
	if (!Array.isArray(releases)) return releases;
	if (options.channel === 'stable' && releases.some((release) => release.prerelease)) {
		return { ok: false, error: 'bad_release' };
	}

	const revokedKeyIds = validateRevokedKeyIds(payload.revokedKeyIds);
	if (revokedKeyIds == null) return { ok: false, error: 'bad_revocation' };

	const effectiveRevokedKeyIds = validatePayloadRevocation(revokedKeyIds, options.registry, options.revokedKeyIds);
	if (effectiveRevokedKeyIds == null) return { ok: false, error: 'bad_revocation' };

	return {
		ok: true,
		payload: {
			schemaVersion: 2,
			channel: options.channel,
			sequence,
			issuedAt,
			expiresAt,
			releases,
			revokedKeyIds,
		},
		effectiveRevokedKeyIds,
	};
}

function verifySignature(
	signature: SignedReleaseSignature,
	message: Buffer,
	registry: Record<string, TrustedReleaseKey>,
	revokedKeyIds: ReadonlySet<string>,
): { ok: true; family: ReleaseKeyFamily } | ReleaseManifestFailure {
	const key = registry[signature.keyId];
	if (key == null) return { ok: false, error: 'unknown_key' };
	if (key.status !== 'active' && key.status !== 'backup') return { ok: false, error: 'key_not_usable' };
	if (revokedKeyIds.has(signature.keyId)) return { ok: false, error: 'key_not_usable' };
	if (key.alg !== signature.alg) return { ok: false, error: 'alg_mismatch' };

	let sigBuf: Buffer;
	try {
		sigBuf = Buffer.from(signature.sig, 'base64');
	} catch {
		return { ok: false, error: 'malformed_signature' };
	}
	if (sigBuf.length === 0 || sigBuf.toString('base64') !== signature.sig) {
		return { ok: false, error: 'malformed_signature' };
	}
	if (sigBuf.length !== RELEASE_SIGNATURE_BYTES[signature.alg]) {
		return { ok: false, error: 'bad_signature_length' };
	}

	const keyResult = validateRegistryKey(key);
	if ('ok' in keyResult) return { ok: false, error: keyResult.error, detail: keyResult.detail };

	let verified = false;
	try {
		verified = crypto.verify(null, message, keyResult.keyObject, sigBuf);
	} catch {
		return { ok: false, error: 'bad_signature' };
	}
	if (!verified) return { ok: false, error: 'bad_signature' };

	return { ok: true, family: RELEASE_SIGNATURE_FAMILY[signature.alg] };
}

export function verifySignedReleaseManifest(input: unknown, options: VerifySignedReleaseManifestOptions): VerifySignedReleaseManifestResult {
	if (!isRecord(input) || input.schemaVersion !== 2) return { ok: false, error: 'unsupported_schema' };
	if (typeof input.payload !== 'string' || !Array.isArray(input.signatures)) {
		return { ok: false, error: 'malformed_envelope' };
	}

	const payload = input.payload;
	const payloadBytes = Buffer.byteLength(payload, 'utf8');
	if (payloadBytes < 1) return { ok: false, error: 'malformed_envelope' };
	if (payloadBytes > RELEASE_MANIFEST_MAX_PAYLOAD_BYTES) return { ok: false, error: 'payload_too_large' };

	if (input.signatures.length < 2 || input.signatures.length > RELEASE_MANIFEST_MAX_SIGNATURES) {
		return { ok: false, error: 'signature_count' };
	}

	const signatures: SignedReleaseSignature[] = [];
	const familyKeyIds: Record<ReleaseKeyFamily, Set<string>> = {
		'ml-dsa': new Set(),
		'slh-dsa': new Set(),
	};

	for (const rawSignature of input.signatures) {
		if (!isRecord(rawSignature)) return { ok: false, error: 'malformed_signature' };
		if (typeof rawSignature.keyId !== 'string' || typeof rawSignature.alg !== 'string' || typeof rawSignature.sig !== 'string') {
			return { ok: false, error: 'malformed_signature' };
		}
		if (rawSignature.alg !== 'ml-dsa-87' && rawSignature.alg !== 'slh-dsa-sha2-256s' && rawSignature.alg !== 'slh-dsa-sha2-128s') {
			return { ok: false, error: 'malformed_signature' };
		}
		const alg = rawSignature.alg as ReleaseSignatureAlgorithm;
		const family = RELEASE_SIGNATURE_FAMILY[alg];
		familyKeyIds[family].add(rawSignature.keyId);
		if (familyKeyIds[family].size > RELEASE_MANIFEST_MAX_SIGNATURES_PER_FAMILY) {
			return { ok: false, error: 'signature_count' };
		}
		signatures.push({ keyId: rawSignature.keyId, alg, sig: rawSignature.sig });
	}

	const revoked = new Set<string>([...options.revokedKeyIds, ...getRetiredKeyIds(options.registry)]);
	const message = buildSigningMessage(payload);
	const validFamilies = new Set<ReleaseKeyFamily>();
	const validKeyIds = new Set<string>();
	const failures: Array<{ signature: SignedReleaseSignature; failure: ReleaseManifestFailure }> = [];
	const familyFailures: Partial<Record<ReleaseKeyFamily, ReleaseManifestFailure>> = {};

	// 失効済みの鍵は無視し、系統ごとに有効な署名が1つ以上あれば受理する（設計 7.2）。
	// 同じ keyId の不正な重複は、有効な署名が別にあれば無視する。
	for (const signature of signatures) {
		const family = RELEASE_SIGNATURE_FAMILY[signature.alg];
		const result = verifySignature(signature, message, options.registry, revoked);
		if (result.ok) {
			validFamilies.add(result.family);
			validKeyIds.add(signature.keyId);
		} else {
			failures.push({ signature, failure: result });
			if (familyFailures[family] == null) familyFailures[family] = result;
		}
	}

	const fatalFailure = failures.find(({ signature }) =>
		!revoked.has(signature.keyId) && !validKeyIds.has(signature.keyId));
	if (fatalFailure != null) return fatalFailure.failure;

	for (const family of ['ml-dsa', 'slh-dsa'] as const) {
		if (validFamilies.has(family)) continue;
		const failure = familyFailures[family];
		if (failure != null) return failure;
		return { ok: false, error: 'missing_family' };
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(payload) as unknown;
	} catch {
		return { ok: false, error: 'malformed_payload' };
	}

	const payloadResult = validateReleasePayload(parsed, {
		channel: options.channel,
		nowMs: options.nowMs,
		registry: options.registry,
		revokedKeyIds: options.revokedKeyIds,
	});
	if (!payloadResult.ok) return payloadResult;

	return {
		ok: true,
		payload: payloadResult.payload,
		payloadSha256: payloadSha256(payload),
		effectiveRevokedKeyIds: payloadResult.effectiveRevokedKeyIds,
		validFamilies: [...validFamilies].sort(),
	};
}
