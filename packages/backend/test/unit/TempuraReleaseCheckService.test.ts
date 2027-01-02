/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import {
	extractTempuraVersion,
	getReleaseChannel,
	payloadSha256,
	RELEASE_MANIFEST_PATHS,
	RELEASE_MANIFEST_URLS,
	selectLatestRelease,
	serializeReleasePayload,
	TRUSTED_RELEASE_KEYS,
	type ReleaseChannel,
	type ReleaseManifestEntry,
	type ReleaseManifestPayload,
	type SignedReleaseEnvelope,
	type TrustedReleaseKey,
} from '../../src/core/TempuraReleaseManifest.js';
import { SAVE_MANIFEST_STATE_SCRIPT, TempuraReleaseCheckService, type TempuraReleaseCheckState } from '../../src/core/TempuraReleaseCheckService.js';

type TestKey = {
	keyId: string;
	alg: 'ml-dsa-87' | 'slh-dsa-sha2-256s';
	status: 'active' | 'backup';
	privateKeyDer: Buffer;
	registry: TrustedReleaseKey;
};

const STABLE_VERSION = '2.0.33';
const DEV_VERSION = '2.0.34-dev';
const OLD_CHECKED_AT = '2026-12-20T00:00:00.000Z';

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
	const spkiSha256 = crypto.createHash('sha256').update(pair.publicKey).digest('hex');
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

function makeRelease(version: string): ReleaseManifestEntry {
	return {
		version,
		releaseUrl: `https://github.com/lqvp/misskey-tempura/releases/tag/v${version}`,
		prerelease: version.includes('-'),
	};
}

function makePayload(channel: ReleaseChannel, sequence: number, options: { releases?: ReleaseManifestEntry[]; revokedKeyIds?: string[]; expiresAt?: string } = {}): ReleaseManifestPayload {
	const now = Date.now();
	return {
		schemaVersion: 2,
		channel,
		sequence,
		issuedAt: new Date(now - 60_000).toISOString(),
		expiresAt: options.expiresAt ?? new Date(now + 180 * 24 * 60 * 60 * 1000).toISOString(),
		releases: options.releases ?? (channel === 'stable'
			? [makeRelease(STABLE_VERSION)]
			: [makeRelease(STABLE_VERSION), makeRelease(DEV_VERSION)]),
		revokedKeyIds: options.revokedKeyIds ?? [],
	};
}

function signPayload(payload: ReleaseManifestPayload, signers: TestKey[]): SignedReleaseEnvelope {
	const serialized = serializeReleasePayload(payload);
	const message = Buffer.from(`misskey-tempura-release-manifest-v2\n${serialized}`, 'utf8');
	return {
		schemaVersion: 2,
		payload: serialized,
		signatures: signers.map((signer) => ({
			keyId: signer.keyId,
			alg: signer.alg,
			sig: crypto.sign(null, message, crypto.createPrivateKey({ key: signer.privateKeyDer, format: 'der', type: 'pkcs8' })).toString('base64'),
		})),
	};
}

class FakeRedis {
	public readonly store = new Map<string, string>();
	public readonly get = vi.fn(async (key: string): Promise<string | null> => this.store.get(key) ?? null);
	public readonly set = vi.fn(async (key: string, value: string, ...args: unknown[]): Promise<'OK' | null> => {
		if (args.includes('NX') && this.store.has(key)) return null;
		this.store.set(key, value);
		return 'OK';
	});
	public readonly del = vi.fn(async (key: string): Promise<number> => this.store.delete(key) ? 1 : 0);
	public readonly eval = vi.fn(async (script: string, numKeys: number, ...args: string[]): Promise<number> => {
		if (script.includes('DEL')) {
			const key = args[0];
			const token = args[1];
			if (this.store.get(key) === token) {
				this.store.delete(key);
				return 1;
			}
			return 0;
		}

		const keys = args.slice(0, numKeys);
		const values = args.slice(numKeys);
		const [metaKey, stateKey, revokedKey, stateChannelKey] = keys;
		const [newMeta, newState, newRevoked, newSequenceRaw, newHash, newChannel] = values;
		const current = this.store.get(metaKey);
		if (current != null) {
			let meta: { sequence?: unknown; payloadSha256?: unknown };
			try {
				meta = JSON.parse(current) as { sequence?: unknown; payloadSha256?: unknown };
			} catch {
				return -2;
			}
			const currentSequence = typeof meta.sequence === 'number' ? meta.sequence : null;
			if (currentSequence == null) return -2;
			const newSequence = Number(newSequenceRaw);
			if (newSequence < currentSequence) return 0;
			if (newSequence === currentSequence && newHash !== meta.payloadSha256) return -1;
		}
		const existingRevokedRaw = this.store.get(revokedKey);
		let existingRevoked: string[] = [];
		if (existingRevokedRaw != null) {
			try {
				const parsed = JSON.parse(existingRevokedRaw) as unknown;
				if (Array.isArray(parsed)) existingRevoked = parsed.filter((id): id is string => typeof id === 'string');
			} catch {
				return -3;
			}
		}
		const incomingRevoked = JSON.parse(newRevoked) as string[];
		this.store.set(metaKey, newMeta);
		this.store.set(stateKey, newState);
		this.store.set(revokedKey, JSON.stringify([...new Set([...existingRevoked, ...incomingRevoked])].sort()));
		this.store.set(stateChannelKey, newChannel);
		return 1;
	});
	public readonly exists = vi.fn(async (key: string): Promise<number> => this.store.has(key) ? 1 : 0);
}

class TestTempuraReleaseCheckService extends TempuraReleaseCheckService {
	constructor(
		config: { packageVersion: string },
		redis: FakeRedis,
		httpRequestService: { getJson: ReturnType<typeof vi.fn> },
		private readonly testRegistry: Record<string, TrustedReleaseKey>,
		private readonly urls: Record<ReleaseChannel, string[]>,
	) {
		super(config as any, redis as any, httpRequestService as any);
	}

	protected override getReleaseKeyRegistry(): Record<string, TrustedReleaseKey> {
		return this.testRegistry;
	}

	protected override getManifestUrls(channel: ReleaseChannel): string[] {
		return this.urls[channel];
	}
}

function createService(packageVersion = '2026.12.0-tempura-2.0.33', options: { urls?: Record<ReleaseChannel, string[]>; http?: { getJson: ReturnType<typeof vi.fn> } } = {}) {
	const redis = new FakeRedis();
	const config = { packageVersion };
	const httpRequestService = options.http ?? { getJson: vi.fn() };
	const urls = options.urls ?? {
		stable: ['https://mirror1.example/stable.json', 'https://mirror2.example/stable.json'],
		dev: ['https://mirror1.example/dev.json', 'https://mirror2.example/dev.json'],
	};
	const service = new TestTempuraReleaseCheckService(config, redis, httpRequestService, registry, urls);
	return { service, redis, config, httpRequestService, urls };
}

function state(currentVersion: string, status: 'latest' | 'outdated' | 'unknown', checkedAt = OLD_CHECKED_AT): TempuraReleaseCheckState {
	return {
		status,
		currentVersion,
		latestVersion: status === 'unknown' ? null : status === 'outdated' ? STABLE_VERSION : currentVersion,
		releaseUrl: status === 'unknown' ? null : `https://github.com/lqvp/misskey-tempura/releases/tag/v${status === 'outdated' ? STABLE_VERSION : currentVersion}`,
		checkedAt,
	};
}

function meta(channel: ReleaseChannel, sequence: number, payload: ReleaseManifestPayload, expiresAt?: string) {
	return {
		channel,
		sequence,
		issuedAt: payload.issuedAt,
		expiresAt: expiresAt ?? payload.expiresAt,
		payloadSha256: payloadSha256(serializeReleasePayload(payload)),
	};
}

function storeState(redis: FakeRedis, value: TempuraReleaseCheckState, channel: ReleaseChannel = 'stable') {
	redis.store.set('tempuraReleaseCheck:state', JSON.stringify(value));
	redis.store.set('tempuraReleaseCheck:stateChannel', channel);
	redis.store.set(`tempuraReleaseCheck:manifestMeta:${channel}`, JSON.stringify(meta(channel, 1, makePayload(channel, 1))));
}

beforeAll(() => {
	keys = [
		generateKey('mldsa87-main-2026', 'ml-dsa-87', 'active'),
		generateKey('mldsa87-backup-2026', 'ml-dsa-87', 'backup'),
		generateKey('slhdsa256-main-2026', 'slh-dsa-sha2-256s', 'active'),
		generateKey('slhdsa256-backup-2026', 'slh-dsa-sha2-256s', 'backup'),
	];
	registry = Object.fromEntries(keys.map((key) => [key.keyId, key.registry]));
	Object.assign(TRUSTED_RELEASE_KEYS, registry);
});

afterAll(() => {
	for (const keyId of Object.keys(TRUSTED_RELEASE_KEYS)) delete TRUSTED_RELEASE_KEYS[keyId];
});

describe('TempuraReleaseCheckService', () => {
	test('keeps the exported version helpers compatible', () => {
		expect(extractTempuraVersion('2026.12.0-tempura-2.0.30')).toBe('2.0.30');
		expect(extractTempuraVersion('2026.12.0-tempura-2.0.31-dev')).toBe('2.0.31-dev');
		expect(extractTempuraVersion('2026.12.0')).toBeNull();
		expect(getReleaseChannel(DEV_VERSION)).toBe('dev');
		expect(getReleaseChannel(STABLE_VERSION)).toBe('stable');
	});

	test('selects latest releases per channel', () => {
		const releases = [makeRelease(STABLE_VERSION), makeRelease(DEV_VERSION)];
		expect(selectLatestRelease(releases, false)?.version).toBe(STABLE_VERSION);
		expect(selectLatestRelease(releases, true)?.version).toBe(DEV_VERSION);
	});

	test('manifest paths and URLs are channel-specific', () => {
		expect(RELEASE_MANIFEST_PATHS.stable).toBe('scripts/tempura-release-manifest-stable.json');
		expect(RELEASE_MANIFEST_PATHS.dev).toBe('scripts/tempura-release-manifest-dev.json');
		expect(RELEASE_MANIFEST_URLS.stable[0]).toContain('/master/');
		expect(RELEASE_MANIFEST_URLS.dev[0]).toContain('/develop/');
	});

	test('Lua script writes an empty JSON array when no keys are revoked', () => {
		expect(SAVE_MANIFEST_STATE_SCRIPT).toContain('if #mergedRevoked == 0 then');
		expect(SAVE_MANIFEST_STATE_SCRIPT).toContain("redis.call('SET', revokedKey, '[]')");
		expect(SAVE_MANIFEST_STATE_SCRIPT).toContain("if not okIncoming or type(incoming) ~= 'table' then");
		expect(SAVE_MANIFEST_STATE_SCRIPT).toContain('if #mergedRevoked > 32 then');
	});

	describe('getState', () => {
		test('ignores a state saved by the previous version and immediately picks up a fresh state', async () => {
			const { service, redis } = createService('2026.12.0-tempura-2.0.32');

			storeState(redis, state('2.0.31', 'outdated'));
			await expect(service.getState()).resolves.toEqual({
				status: 'unknown',
				currentVersion: '2.0.32',
				latestVersion: null,
				releaseUrl: null,
				checkedAt: null,
			});

			storeState(redis, state('2.0.32', 'latest'));
			await expect(service.getState()).resolves.toEqual(state('2.0.32', 'latest'));
			expect(redis.get).toHaveBeenCalledTimes(4);
		});

		test('does not reuse a memory-cached state whose currentVersion differs from the package version', async () => {
			const { service, redis, config } = createService('2026.12.0-tempura-2.0.31');

			storeState(redis, state('2.0.31', 'latest'));
			await expect(service.getState()).resolves.toEqual(state('2.0.31', 'latest'));

			config.packageVersion = '2026.12.0-tempura-2.0.32';
			storeState(redis, state('2.0.31', 'outdated'));
			await expect(service.getState()).resolves.toEqual({
				status: 'unknown',
				currentVersion: '2.0.32',
				latestVersion: null,
				releaseUrl: null,
				checkedAt: null,
			});

			storeState(redis, state('2.0.32', 'latest'));
			await expect(service.getState()).resolves.toEqual(state('2.0.32', 'latest'));
			expect(redis.get).toHaveBeenCalledTimes(7);
		});

		test('caches an unknown state briefly when Redis fails', async () => {
			vi.useFakeTimers();
			try {
				const { service, redis } = createService();
				redis.get.mockRejectedValueOnce(new Error('Redis unavailable'));

				await expect(service.getState()).resolves.toEqual({
					status: 'unknown',
					currentVersion: '2.0.33',
					latestVersion: null,
					releaseUrl: null,
					checkedAt: null,
				});
				await expect(service.getState()).resolves.toEqual({
					status: 'unknown',
					currentVersion: '2.0.33',
					latestVersion: null,
					releaseUrl: null,
					checkedAt: null,
				});
				expect(redis.get).toHaveBeenCalledTimes(1);

				vi.advanceTimersByTime(10 * 1000 + 1);
				storeState(redis, state('2.0.33', 'latest'));
				await expect(service.getState()).resolves.toEqual(state('2.0.33', 'latest'));
				expect(redis.get).toHaveBeenCalledTimes(4);
			} finally {
				vi.useRealTimers();
			}
		});

		test('returns unknown without caching for malformed or invalid state', async () => {
			const { service, redis } = createService();

			redis.store.set('tempuraReleaseCheck:state', 'not-json');
			await expect(service.getState()).resolves.toMatchObject({ status: 'unknown' });
			redis.store.set('tempuraReleaseCheck:state', JSON.stringify({ status: 'bogus' }));
			await expect(service.getState()).resolves.toMatchObject({ status: 'unknown' });
			storeState(redis, state('2.0.33', 'latest'));
			await expect(service.getState()).resolves.toEqual(state('2.0.33', 'latest'));
			expect(redis.get).toHaveBeenCalledTimes(5);
		});

		test('returns unknown when the stored manifest metadata is expired', async () => {
			const { service, redis } = createService('2026.12.0-tempura-2.0.33');
			storeState(redis, state('2.0.33', 'latest'));
			redis.store.set('tempuraReleaseCheck:manifestMeta:stable', JSON.stringify(meta('stable', 1, makePayload('stable', 1, {
				expiresAt: new Date(Date.now() - 1000).toISOString(),
			}))));

			await expect(service.getState()).resolves.toMatchObject({ status: 'unknown', latestVersion: null });
		});

		test('returns unknown when the stored state belongs to another channel', async () => {
			const { service, redis } = createService('2026.12.0-tempura-2.0.33');
			storeState(redis, state('2.0.33', 'latest'));
			redis.store.set('tempuraReleaseCheck:stateChannel', 'dev');

			await expect(service.getState()).resolves.toMatchObject({ status: 'unknown', latestVersion: null });
		});

		test('does not return a stored state with a release URL outside the allowlist', async () => {
			const { service, redis } = createService('2026.12.0-tempura-2.0.33');
			storeState(redis, {
				...state('2.0.33', 'latest'),
				releaseUrl: 'https://example.com/releases/tag/v2.0.33',
			});

			await expect(service.getState()).resolves.toMatchObject({ status: 'unknown', latestVersion: null });
		});
	});

	describe('checkNow', () => {
		test('fetches all mirrors, verifies signatures, and stores state, meta, and revocation atomically', async () => {
			const payload = makePayload('stable', 1);
			const envelope = signPayload(payload, [keys[0], keys[2]]);
			const { service, redis, httpRequestService } = createService('2026.12.0-tempura-2.0.32', {
				http: { getJson: vi.fn(async () => envelope) },
			});

			const result = await service.checkNow();

			expect(result).toMatchObject({
				status: 'outdated',
				currentVersion: '2.0.32',
				latestVersion: STABLE_VERSION,
				releaseUrl: `https://github.com/lqvp/misskey-tempura/releases/tag/v${STABLE_VERSION}`,
			});
			expect(httpRequestService.getJson).toHaveBeenCalledTimes(2);
			expect(JSON.parse(redis.store.get('tempuraReleaseCheck:manifestMeta:stable')!)).toMatchObject({
				channel: 'stable',
				sequence: 1,
				payloadSha256: payloadSha256(envelope.payload),
			});
			expect(JSON.parse(redis.store.get('tempuraReleaseCheck:state')!)).toMatchObject(result);
			expect(JSON.parse(redis.store.get('tempuraReleaseCheck:revokedKeyIds')!)).toEqual([]);
		});

		test('uses the dev channel for prerelease versions and includes dev releases', async () => {
			const payload = makePayload('dev', 1);
			const envelope = signPayload(payload, [keys[0], keys[2]]);
			const { service } = createService('2026.12.0-tempura-2.0.34-dev', {
				http: { getJson: vi.fn(async () => envelope) },
			});

			await expect(service.checkNow()).resolves.toMatchObject({
				status: 'latest',
				currentVersion: DEV_VERSION,
				latestVersion: DEV_VERSION,
			});
		});

		test('selects the maximum sequence across mirrors and ignores invalid mirrors', async () => {
			const older = signPayload(makePayload('stable', 1), [keys[0], keys[2]]);
			const newer = signPayload(makePayload('stable', 2, {
				releases: [makeRelease(STABLE_VERSION), makeRelease('2.0.34')],
			}), [keys[0], keys[2]]);
			const invalid = { schemaVersion: 2, payload: '{}', signatures: [] };
			const { service, redis } = createService('2026.12.0-tempura-2.0.33', {
				http: {
					getJson: vi.fn(async (url: string) => {
						if (url.includes('mirror1')) return older;
						if (url.includes('mirror2')) return newer;
						return invalid;
					}),
				},
			});

			await expect(service.checkNow()).resolves.toMatchObject({ latestVersion: '2.0.34' });
			expect(JSON.parse(redis.store.get('tempuraReleaseCheck:manifestMeta:stable')!).sequence).toBe(2);
		});

		test('rejects a split view at the maximum sequence and falls back to unknown without metadata', async () => {
			const first = signPayload(makePayload('stable', 2), [keys[0], keys[2]]);
			const second = signPayload(makePayload('stable', 2, {
				releases: [makeRelease('2.0.34')],
			}), [keys[0], keys[2]]);
			const { service, redis } = createService('2026.12.0-tempura-2.0.33', {
				http: {
					getJson: vi.fn(async (url: string) => url.includes('mirror1') ? first : second),
				},
			});

			await expect(service.checkNow()).resolves.toMatchObject({ status: 'unknown', latestVersion: null });
			expect(redis.store.has('tempuraReleaseCheck:manifestMeta:stable')).toBe(false);
		});

		test('rejects rollback and keeps a fresh stored state', async () => {
			const storedPayload = makePayload('stable', 5);
			const storedState = state('2.0.33', 'latest');
			const rollbackEnvelope = signPayload(makePayload('stable', 4), [keys[0], keys[2]]);
			const { service, redis } = createService('2026.12.0-tempura-2.0.33', {
				http: { getJson: vi.fn(async () => rollbackEnvelope) },
			});
			redis.store.set('tempuraReleaseCheck:state', JSON.stringify(storedState));
			redis.store.set('tempuraReleaseCheck:stateChannel', 'stable');
			redis.store.set('tempuraReleaseCheck:manifestMeta:stable', JSON.stringify(meta('stable', 5, storedPayload)));

			await expect(service.checkNow()).resolves.toEqual(storedState);
			expect(JSON.parse(redis.store.get('tempuraReleaseCheck:manifestMeta:stable')!).sequence).toBe(5);
		});

		test('falls back to unknown when the stored metadata is expired and all mirrors fail', async () => {
			const storedPayload = makePayload('stable', 5, {
				expiresAt: new Date(Date.now() - 1000).toISOString(),
			});
			const storedState = state('2.0.33', 'latest');
			const { service, redis } = createService('2026.12.0-tempura-2.0.33', {
				http: { getJson: vi.fn(async () => { throw new Error('offline'); }) },
			});
			redis.store.set('tempuraReleaseCheck:state', JSON.stringify(storedState));
			redis.store.set('tempuraReleaseCheck:stateChannel', 'stable');
			redis.store.set('tempuraReleaseCheck:manifestMeta:stable', JSON.stringify(meta('stable', 5, storedPayload)));

			const result = await service.checkNow();
			expect(result.status).toBe('unknown');
			expect(result.latestVersion).toBeNull();
			expect(result.checkedAt).not.toBe(OLD_CHECKED_AT);
		});

		test('recomputes status from the stored state when currentVersion changes during fallback', async () => {
			const storedPayload = makePayload('stable', 5);
			const storedState = state('2.0.32', 'latest');
			const { service, redis } = createService('2026.12.0-tempura-2.0.31', {
				http: { getJson: vi.fn(async () => { throw new Error('offline'); }) },
			});
			redis.store.set('tempuraReleaseCheck:state', JSON.stringify(storedState));
			redis.store.set('tempuraReleaseCheck:stateChannel', 'stable');
			redis.store.set('tempuraReleaseCheck:manifestMeta:stable', JSON.stringify(meta('stable', 5, storedPayload)));

			await expect(service.checkNow()).resolves.toEqual({
				status: 'outdated',
				currentVersion: '2.0.31',
				latestVersion: '2.0.32',
				releaseUrl: `https://github.com/lqvp/misskey-tempura/releases/tag/v2.0.32`,
				checkedAt: OLD_CHECKED_AT,
			});
		});

		test('does not reuse a stored state from another channel during fallback', async () => {
			const storedState = state('2.0.33', 'latest');
			const { service, redis } = createService('2026.12.0-tempura-2.0.33', {
				http: { getJson: vi.fn(async () => { throw new Error('offline'); }) },
			});
			redis.store.set('tempuraReleaseCheck:state', JSON.stringify(storedState));
			redis.store.set('tempuraReleaseCheck:stateChannel', 'dev');
			redis.store.set('tempuraReleaseCheck:manifestMeta:stable', JSON.stringify(meta('stable', 5, makePayload('stable', 5))));

			await expect(service.checkNow()).resolves.toMatchObject({ status: 'unknown', latestVersion: null });
		});

		test('does not reuse a stored state with a release URL outside the allowlist during fallback', async () => {
			const storedState = {
				...state('2.0.33', 'latest'),
				releaseUrl: 'https://example.com/releases/tag/v2.0.33',
			};
			const { service, redis } = createService('2026.12.0-tempura-2.0.33', {
				http: { getJson: vi.fn(async () => { throw new Error('offline'); }) },
			});
			redis.store.set('tempuraReleaseCheck:state', JSON.stringify(storedState));
			redis.store.set('tempuraReleaseCheck:stateChannel', 'stable');
			redis.store.set('tempuraReleaseCheck:manifestMeta:stable', JSON.stringify(meta('stable', 5, makePayload('stable', 5))));

			await expect(service.checkNow()).resolves.toMatchObject({ status: 'unknown', latestVersion: null });
		});

		test('skips processing when another check holds the lock', async () => {
			const storedState = state('2.0.33', 'latest');
			const { service, redis, httpRequestService } = createService('2026.12.0-tempura-2.0.33', {
				http: { getJson: vi.fn() },
			});
			storeState(redis, storedState);
			redis.store.set('tempuraReleaseCheck:lock', 'someone-else');

			await expect(service.checkNow()).resolves.toEqual(storedState);
			expect(httpRequestService.getJson).not.toHaveBeenCalled();
		});

		test('returns unknown when Redis reads fail', async () => {
			const { service, redis } = createService();
			redis.get.mockRejectedValue(new Error('Redis unavailable'));

			await expect(service.checkNow()).resolves.toMatchObject({ status: 'unknown' });
		});

		test('does not overwrite a verified state when a Redis read fails during checkNow', async () => {
			const { service, redis } = createService('2026.12.0-tempura-2.0.33');
			storeState(redis, state('2.0.33', 'latest'));
			redis.get.mockRejectedValueOnce(new Error('Redis unavailable'));

			await expect(service.checkNow()).resolves.toMatchObject({ status: 'unknown' });
			expect(redis.store.get('tempuraReleaseCheck:stateChannel')).toBe('stable');
		});

		test('persists newly revoked keys and rejects manifests signed by them afterwards', async () => {
			const revokedPayload = makePayload('stable', 1, { revokedKeyIds: [keys[0].keyId] });
			const revokedEnvelope = signPayload(revokedPayload, [keys[1], keys[2]]);
			const { service, redis } = createService('2026.12.0-tempura-2.0.33', {
				http: { getJson: vi.fn(async () => revokedEnvelope) },
			});

			await expect(service.checkNow()).resolves.toMatchObject({ status: 'latest' });
			expect(JSON.parse(redis.store.get('tempuraReleaseCheck:revokedKeyIds')!)).toEqual([keys[0].keyId]);

			const oldKeyEnvelope = signPayload(makePayload('stable', 2), [keys[0], keys[2]]);
			redis.store.set('tempuraReleaseCheck:state', JSON.stringify(await service.getState()));
			const http = { getJson: vi.fn(async () => oldKeyEnvelope) };
			const second = new TestTempuraReleaseCheckService(
				{ packageVersion: '2026.12.0-tempura-2.0.33' },
				redis,
				http,
				registry,
				{
					stable: ['https://mirror1.example/stable.json', 'https://mirror2.example/stable.json'],
					dev: ['https://mirror1.example/dev.json', 'https://mirror2.example/dev.json'],
				},
			);
			await expect(second.checkNow()).resolves.toMatchObject({ status: 'latest', latestVersion: STABLE_VERSION });
			expect(JSON.parse(redis.store.get('tempuraReleaseCheck:manifestMeta:stable')!).sequence).toBe(1);
		});

		test('returns unknown when packageVersion has no tempura version', async () => {
			const { service, redis } = createService('2026.12.0');
			await expect(service.checkNow()).resolves.toMatchObject({ status: 'unknown', currentVersion: null });
			expect(JSON.parse(redis.store.get('tempuraReleaseCheck:state')!)).toMatchObject({ status: 'unknown', currentVersion: null });
		});
	});

	test('does not accept an envelope with no matching release in the channel', async () => {
		const payload = makePayload('stable', 1, {
			releases: [makeRelease(DEV_VERSION)],
		});
		const envelope = signPayload(payload, [keys[0], keys[2]]);
		const { service, redis } = createService('2026.12.0-tempura-2.0.33', {
			http: { getJson: vi.fn(async () => envelope) },
		});
		// The payload itself is invalid for the stable channel because a prerelease is present.
		await expect(service.checkNow()).resolves.toMatchObject({ status: 'unknown' });
		expect(redis.store.has('tempuraReleaseCheck:manifestMeta:stable')).toBe(false);
	});
});
