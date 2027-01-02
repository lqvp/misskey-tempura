/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as crypto from 'node:crypto';
import * as Redis from 'ioredis';
import semver from 'semver';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { bindThis } from '@/decorators.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import {
	extractTempuraVersion,
	getReleaseChannel,
	isAllowedReleaseUrl,
	RELEASE_MANIFEST_MAX_REVOKED_KEY_IDS,
	RELEASE_MANIFEST_URLS,
	selectLatestRelease,
	TRUSTED_RELEASE_KEYS,
	validateTrustedReleaseKeys,
	verifySignedReleaseManifest,
	type ReleaseChannel,
	type ReleaseManifestError,
	type StoredManifestMeta,
	type TempuraReleaseInfo,
	type TrustedReleaseKey,
	type VerifySignedReleaseManifestSuccess,
} from '@/core/TempuraReleaseManifest.js';

export { extractTempuraVersion, selectLatestRelease } from '@/core/TempuraReleaseManifest.js';
export type { TempuraReleaseInfo } from '@/core/TempuraReleaseManifest.js';

const STATE_KEY = 'tempuraReleaseCheck:state';
const STATE_CHANNEL_KEY = 'tempuraReleaseCheck:stateChannel';
const MANIFEST_META_KEY_PREFIX = 'tempuraReleaseCheck:manifestMeta:';
const REVOKED_KEY_IDS_KEY = 'tempuraReleaseCheck:revokedKeyIds';
const LOCK_KEY = 'tempuraReleaseCheck:lock';
const LOCK_TTL_MS = 30_000;
const NOTIFIED_VERSION_KEY_PREFIX = 'tempuraReleaseCheck:notified:';
const MEMORY_CACHE_LIFETIME = 1000 * 60 * 5;
const UNKNOWN_MEMORY_CACHE_LIFETIME = 1000 * 10;

function hasVerifiedReleaseUrl(state: TempuraReleaseCheckState): boolean {
	return state.latestVersion != null && state.releaseUrl != null && isAllowedReleaseUrl(state.releaseUrl, state.latestVersion);
}

export const SAVE_MANIFEST_STATE_SCRIPT = `
local metaKey = KEYS[1]
local stateKey = KEYS[2]
local revokedKey = KEYS[3]
local stateChannelKey = KEYS[4]
local newMeta = ARGV[1]
local newState = ARGV[2]
local newRevoked = ARGV[3]
local newSequence = tonumber(ARGV[4])
local newHash = ARGV[5]
local newChannel = ARGV[6]
local current = redis.call('GET', metaKey)
if current then
	local ok, meta = pcall(cjson.decode, current)
	if not ok or type(meta) ~= 'table' then
		return -2
	end
	local currentSequence = tonumber(meta.sequence)
	if currentSequence == nil then
		return -2
	end
	if newSequence < currentSequence then
		return 0
	end
	if newSequence == currentSequence and newHash ~= meta.payloadSha256 then
		return -1
	end
end
local currentRevoked = redis.call('GET', revokedKey)
local mergedRevoked = {}
local seenRevoked = {}
if currentRevoked then
	local ok, existing = pcall(cjson.decode, currentRevoked)
	if not ok or type(existing) ~= 'table' then
		return -3
	end
	for _, id in ipairs(existing) do
		if type(id) ~= 'string' then
			return -3
		end
		if not seenRevoked[id] then
			seenRevoked[id] = true
			mergedRevoked[#mergedRevoked + 1] = id
		end
	end
end
local okIncoming, incoming = pcall(cjson.decode, newRevoked)
if not okIncoming or type(incoming) ~= 'table' then
	return -3
end
for _, id in ipairs(incoming) do
	if type(id) ~= 'string' then
		return -3
	end
	if not seenRevoked[id] then
		seenRevoked[id] = true
		mergedRevoked[#mergedRevoked + 1] = id
	end
end
if #mergedRevoked > ${RELEASE_MANIFEST_MAX_REVOKED_KEY_IDS} then
	return -3
end
table.sort(mergedRevoked)
redis.call('SET', metaKey, newMeta)
redis.call('SET', stateKey, newState)
if #mergedRevoked == 0 then
	redis.call('SET', revokedKey, '[]')
else
	redis.call('SET', revokedKey, cjson.encode(mergedRevoked))
end
redis.call('SET', stateChannelKey, newChannel)
return 1
`;

const RELEASE_LOCK_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
	return redis.call('DEL', KEYS[1])
else
	return 0
end
`;

export type TempuraUpdateStatus = 'latest' | 'outdated' | 'unknown';

export type TempuraReleaseCheckState = {
	status: TempuraUpdateStatus;
	currentVersion: string | null;
	latestVersion: string | null;
	releaseUrl: string | null;
	checkedAt: string | null;
};

type ReadResult<T> = { ok: true; value: T | null } | { ok: false };

type Candidate = {
	result: VerifySignedReleaseManifestSuccess;
	latestRelease: TempuraReleaseInfo;
};

function isState(value: unknown): value is TempuraReleaseCheckState {
	if (typeof value !== 'object' || value == null) return false;
	const state = value as Partial<TempuraReleaseCheckState>;
	return (state.status === 'latest' || state.status === 'outdated' || state.status === 'unknown') &&
		(typeof state.currentVersion === 'string' || state.currentVersion === null) &&
		(typeof state.latestVersion === 'string' || state.latestVersion === null) &&
		(typeof state.releaseUrl === 'string' || state.releaseUrl === null) &&
		(typeof state.checkedAt === 'string' || state.checkedAt === null);
}

function isStoredManifestMeta(value: unknown): value is StoredManifestMeta {
	if (typeof value !== 'object' || value == null) return false;
	const meta = value as Partial<StoredManifestMeta>;
	return (meta.channel === 'stable' || meta.channel === 'dev') &&
		typeof meta.sequence === 'number' && Number.isSafeInteger(meta.sequence) && meta.sequence >= 1 &&
		typeof meta.issuedAt === 'string' && Number.isFinite(Date.parse(meta.issuedAt)) &&
		typeof meta.expiresAt === 'string' && Number.isFinite(Date.parse(meta.expiresAt)) &&
		typeof meta.payloadSha256 === 'string';
}

@Injectable()
export class TempuraReleaseCheckService {
	private readonly logger = new Logger(TempuraReleaseCheckService.name);
	private memoryCache: TempuraReleaseCheckState | null = null;
	private memoryCacheAt = 0;
	private memoryCacheMetaExpiresAt: number | null = null;

	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.redis)
		private redisClient: Redis.Redis,

		private httpRequestService: HttpRequestService,
	) {
		const errors = validateTrustedReleaseKeys(TRUSTED_RELEASE_KEYS);
		if (errors.length > 0) {
			throw new Error(`Invalid trusted release keys: ${errors.join('; ')}`);
		}
	}

	protected getReleaseKeyRegistry(): Record<string, TrustedReleaseKey> {
		return TRUSTED_RELEASE_KEYS;
	}

	protected getManifestUrls(channel: ReleaseChannel): string[] {
		return RELEASE_MANIFEST_URLS[channel];
	}

	private unknownState(checkedAt: string | null = null): TempuraReleaseCheckState {
		return {
			status: 'unknown',
			currentVersion: extractTempuraVersion(this.config.packageVersion),
			latestVersion: null,
			releaseUrl: null,
			checkedAt,
		};
	}

	private unknownAndCache(checkedAt: string | null): TempuraReleaseCheckState {
		const state = this.unknownState(checkedAt);
		this.memoryCache = state;
		this.memoryCacheAt = Date.now();
		this.memoryCacheMetaExpiresAt = null;
		return state;
	}

	private manifestMetaKey(channel: ReleaseChannel): string {
		return `${MANIFEST_META_KEY_PREFIX}${channel}`;
	}

	@bindThis
	public async getState(): Promise<TempuraReleaseCheckState> {
		const currentVersion = extractTempuraVersion(this.config.packageVersion);
		const nowMs = Date.now();
		const cacheAge = nowMs - this.memoryCacheAt;
		if (currentVersion != null && this.memoryCache != null && this.memoryCache.currentVersion === currentVersion) {
			if (this.memoryCache.status === 'unknown') {
				if (cacheAge < UNKNOWN_MEMORY_CACHE_LIFETIME) return this.memoryCache;
			} else if (cacheAge < MEMORY_CACHE_LIFETIME && this.memoryCacheMetaExpiresAt != null && nowMs <= this.memoryCacheMetaExpiresAt && hasVerifiedReleaseUrl(this.memoryCache)) {
				return this.memoryCache;
			}
		}

		let raw: string | null;
		try {
			raw = await this.redisClient.get(STATE_KEY);
		} catch (error) {
			// Redis 障害時は meta 応答を落とさず unknown として扱う。
			// 全リクエストで Redis を叩き続けないよう、unknown だけ短時間キャッシュする。
			this.logger.warn(`Failed to read release state from Redis: ${error instanceof Error ? error.message : String(error)}`);
			return this.unknownAndCache(null);
		}

		if (raw != null) {
			let parsed: unknown;
			try {
				parsed = JSON.parse(raw) as unknown;
			} catch {
				parsed = null;
			}

			// アップグレード直後は、旧バージョンのプロセスが保存した state が Redis に残っている。
			// currentVersion が現在の packageVersion と一致しない state は採用せず、
			// 起動時のバックグラウンドチェックが更新するまで unknown として扱う。
			if (isState(parsed) && currentVersion != null && parsed.currentVersion === currentVersion) {
				if (parsed.status === 'unknown') {
					this.memoryCache = parsed;
					this.memoryCacheAt = nowMs;
					this.memoryCacheMetaExpiresAt = null;
					return parsed;
				}

				const channel = getReleaseChannel(currentVersion);
				const stateChannelResult = await this.readStateChannel();
				if (!stateChannelResult.ok) return this.unknownAndCache(null);
				const metaResult = await this.readManifestMeta(channel);
				if (!metaResult.ok) return this.unknownAndCache(null);
				const metaExpiresAt = metaResult.value == null ? null : Date.parse(metaResult.value.expiresAt);
				if (stateChannelResult.value !== channel || metaExpiresAt == null || !Number.isFinite(metaExpiresAt) || nowMs > metaExpiresAt) {
					return this.unknownAndCache(null);
				}
				if (!hasVerifiedReleaseUrl(parsed)) return this.unknownAndCache(null);

				this.memoryCache = parsed;
				this.memoryCacheAt = nowMs;
				this.memoryCacheMetaExpiresAt = metaExpiresAt;
				return parsed;
			}
		}

		// ここで memoryCache をクリアすると、Redis GET 待ちの間に同じプロセスの
		// saveState() が保存した新しい状態まで消してしまう。期限切れ・バージョン不一致は
		// 冒頭のチェックで既に除外しているため、既存のキャッシュには触れない。
		return this.unknownState();
	}

	private async saveState(state: TempuraReleaseCheckState, channel: ReleaseChannel | null = null): Promise<void> {
		this.memoryCache = state;
		this.memoryCacheAt = Date.now();
		this.memoryCacheMetaExpiresAt = null;
		try {
			await this.redisClient.set(STATE_KEY, JSON.stringify(state));
			if (channel == null) {
				await this.redisClient.del(STATE_CHANNEL_KEY);
			} else {
				await this.redisClient.set(STATE_CHANNEL_KEY, channel);
			}
		} catch (error) {
			this.logger.warn(`Failed to save release state to Redis: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	private async readStoredState(): Promise<ReadResult<TempuraReleaseCheckState>> {
		try {
			const raw = await this.redisClient.get(STATE_KEY);
			if (raw == null) return { ok: true, value: null };
			const parsed = JSON.parse(raw) as unknown;
			return { ok: true, value: isState(parsed) ? parsed : null };
		} catch (error) {
			this.logger.warn(`Failed to read release state from Redis: ${error instanceof Error ? error.message : String(error)}`);
			return { ok: false };
		}
	}

	private async readStateChannel(): Promise<ReadResult<ReleaseChannel>> {
		try {
			const raw = await this.redisClient.get(STATE_CHANNEL_KEY);
			if (raw == null) return { ok: true, value: null };
			if (raw !== 'stable' && raw !== 'dev') return { ok: false };
			return { ok: true, value: raw };
		} catch (error) {
			this.logger.warn(`Failed to read release state channel from Redis: ${error instanceof Error ? error.message : String(error)}`);
			return { ok: false };
		}
	}

	private async readManifestMeta(channel: ReleaseChannel): Promise<ReadResult<StoredManifestMeta>> {
		try {
			const raw = await this.redisClient.get(this.manifestMetaKey(channel));
			if (raw == null) return { ok: true, value: null };
			const parsed = JSON.parse(raw) as unknown;
			if (!isStoredManifestMeta(parsed) || parsed.channel !== channel) return { ok: false };
			return { ok: true, value: parsed };
		} catch (error) {
			this.logger.warn(`Failed to read manifest metadata from Redis: ${error instanceof Error ? error.message : String(error)}`);
			return { ok: false };
		}
	}

	private async readRevokedKeyIds(): Promise<ReadResult<Set<string>>> {
		try {
			const raw = await this.redisClient.get(REVOKED_KEY_IDS_KEY);
			if (raw == null) return { ok: true, value: new Set() };
			const parsed = JSON.parse(raw) as unknown;
			if (!Array.isArray(parsed) || !parsed.every((id): id is string => typeof id === 'string')) {
				return { ok: false };
			}
			return { ok: true, value: new Set(parsed) };
		} catch (error) {
			this.logger.warn(`Failed to read revoked release keys from Redis: ${error instanceof Error ? error.message : String(error)}`);
			return { ok: false };
		}
	}

	private async acquireLock(): Promise<string | null> {
		const token = crypto.randomUUID();
		try {
			const result = await this.redisClient.set(LOCK_KEY, token, 'PX', LOCK_TTL_MS, 'NX');
			return result === 'OK' ? token : null;
		} catch (error) {
			this.logger.warn(`Failed to acquire release check lock: ${error instanceof Error ? error.message : String(error)}`);
			return null;
		}
	}

	private async releaseLock(token: string): Promise<void> {
		try {
			await this.redisClient.eval(RELEASE_LOCK_SCRIPT, 1, LOCK_KEY, token);
		} catch (error) {
			this.logger.warn(`Failed to release release check lock: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	private async saveManifestState(
		state: TempuraReleaseCheckState,
		meta: StoredManifestMeta,
		effectiveRevokedKeyIds: string[],
	): Promise<boolean> {
		const result = await this.redisClient.eval(
			SAVE_MANIFEST_STATE_SCRIPT,
			4,
			this.manifestMetaKey(meta.channel),
			STATE_KEY,
			REVOKED_KEY_IDS_KEY,
			STATE_CHANNEL_KEY,
			JSON.stringify(meta),
			JSON.stringify(state),
			JSON.stringify(effectiveRevokedKeyIds),
			String(meta.sequence),
			meta.payloadSha256,
			meta.channel,
		) as number;

		if (result === 1) {
			this.memoryCache = state;
			this.memoryCacheAt = Date.now();
			this.memoryCacheMetaExpiresAt = Date.parse(meta.expiresAt);
			return true;
		}

		return false;
	}

	private async fallback(
		channel: ReleaseChannel,
		currentVersion: string,
		nowMs: number,
		meta: StoredManifestMeta | null,
		storedState: TempuraReleaseCheckState | null,
		storedChannel: ReleaseChannel | null,
	): Promise<TempuraReleaseCheckState> {
		const checkedAt = new Date(nowMs).toISOString();
		const metaExpiresAt = meta == null ? null : Date.parse(meta.expiresAt);
		const metaIsFresh = meta != null && metaExpiresAt != null && Number.isFinite(metaExpiresAt) && nowMs <= metaExpiresAt;

		if (metaIsFresh && storedChannel === channel && storedState != null && storedState.latestVersion != null && semver.valid(storedState.latestVersion) != null && hasVerifiedReleaseUrl(storedState)) {
			const state: TempuraReleaseCheckState = {
				status: semver.lt(currentVersion, storedState.latestVersion) ? 'outdated' : 'latest',
				currentVersion,
				latestVersion: storedState.latestVersion,
				releaseUrl: storedState.releaseUrl,
				checkedAt: storedState.checkedAt,
			};
			await this.saveState(state, channel);
			this.memoryCacheMetaExpiresAt = metaExpiresAt;
			return state;
		}

		const state = this.unknownState(checkedAt);
		await this.saveState(state, null);
		return state;
	}

	private logVerificationFailure(error: ReleaseManifestError, detail?: string): void {
		this.logger.debug(`Release manifest verification failed: ${error}${detail == null ? '' : ` (${detail})`}`);
	}

	private async checkNowWithLock(): Promise<TempuraReleaseCheckState> {
		const nowMs = Date.now();
		const checkedAt = new Date(nowMs).toISOString();
		const currentVersion = extractTempuraVersion(this.config.packageVersion);
		if (currentVersion == null) {
			const state = this.unknownState(checkedAt);
			await this.saveState(state, null);
			return state;
		}

		const channel = getReleaseChannel(currentVersion);
		const revokedResult = await this.readRevokedKeyIds();
		if (!revokedResult.ok) return this.unknownAndCache(checkedAt);
		const metaResult = await this.readManifestMeta(channel);
		if (!metaResult.ok) return this.unknownAndCache(checkedAt);
		const stateResult = await this.readStoredState();
		if (!stateResult.ok) return this.unknownAndCache(checkedAt);
		const stateChannelResult = await this.readStateChannel();
		if (!stateChannelResult.ok) return this.unknownAndCache(checkedAt);

		const urls = this.getManifestUrls(channel);
		const responses = await Promise.allSettled(urls.map(async (url) => await this.httpRequestService.getJson<unknown>(url)));
		const registry = this.getReleaseKeyRegistry();
		const revokedKeyIds = revokedResult.value ?? new Set<string>();
		const candidates: Candidate[] = [];

		for (const response of responses) {
			if (response.status === 'rejected') continue;
			const verification = verifySignedReleaseManifest(response.value, {
				channel,
				nowMs,
				registry,
				revokedKeyIds,
			});
			if (!verification.ok) {
				this.logVerificationFailure(verification.error, verification.detail);
				continue;
			}
			const latestRelease = selectLatestRelease(verification.payload.releases, channel === 'dev');
			if (latestRelease == null) {
				this.logVerificationFailure('no_release');
				continue;
			}
			candidates.push({ result: verification, latestRelease });
		}

		if (candidates.length === 0) {
			this.logVerificationFailure('all_mirrors_failed');
			return await this.fallback(channel, currentVersion, nowMs, metaResult.value, stateResult.value, stateChannelResult.value);
		}

		const maxSequence = Math.max(...candidates.map((candidate) => candidate.result.payload.sequence));
		const top = candidates.filter((candidate) => candidate.result.payload.sequence === maxSequence);
		if (new Set(top.map((candidate) => candidate.result.payloadSha256)).size > 1) {
			this.logVerificationFailure('split_view');
			return await this.fallback(channel, currentVersion, nowMs, metaResult.value, stateResult.value, stateChannelResult.value);
		}

		const selected = top[0];
		const meta = metaResult.value;
		if (meta != null) {
			if (maxSequence < meta.sequence) {
				this.logVerificationFailure('rollback');
				return await this.fallback(channel, currentVersion, nowMs, meta, stateResult.value, stateChannelResult.value);
			}
			if (maxSequence === meta.sequence && selected.result.payloadSha256 !== meta.payloadSha256) {
				this.logVerificationFailure('split_view');
				return await this.fallback(channel, currentVersion, nowMs, meta, stateResult.value, stateChannelResult.value);
			}
			if (maxSequence > meta.sequence && Date.parse(selected.result.payload.issuedAt) < Date.parse(meta.issuedAt)) {
				this.logger.warn(`Release manifest issuedAt moved backwards: ${selected.result.payload.issuedAt} < ${meta.issuedAt}`);
			}
		}

		const state: TempuraReleaseCheckState = {
			status: semver.lt(currentVersion, selected.latestRelease.version) ? 'outdated' : 'latest',
			currentVersion,
			latestVersion: selected.latestRelease.version,
			releaseUrl: selected.latestRelease.releaseUrl,
			checkedAt,
		};
		const newMeta: StoredManifestMeta = {
			channel,
			sequence: selected.result.payload.sequence,
			issuedAt: selected.result.payload.issuedAt,
			expiresAt: selected.result.payload.expiresAt,
			payloadSha256: selected.result.payloadSha256,
		};

		const saved = await this.saveManifestState(state, newMeta, selected.result.effectiveRevokedKeyIds);
		if (!saved) {
			this.memoryCache = null;
			this.memoryCacheAt = 0;
			this.memoryCacheMetaExpiresAt = null;
			return await this.getState();
		}
		return state;
	}

	@bindThis
	public async checkNow(): Promise<TempuraReleaseCheckState> {
		const lockToken = await this.acquireLock();
		if (lockToken == null) return await this.getState();

		try {
			return await this.checkNowWithLock();
		} catch (error) {
			this.logger.warn(`Release check failed: ${error instanceof Error ? error.message : String(error)}`);
			return this.unknownAndCache(new Date().toISOString());
		} finally {
			await this.releaseLock(lockToken);
		}
	}

	@bindThis
	public async hasClaimedNotification(version: string): Promise<boolean> {
		return await this.redisClient.exists(`${NOTIFIED_VERSION_KEY_PREFIX}${version}`) === 1;
	}

	@bindThis
	public async claimNotification(version: string): Promise<boolean> {
		return await this.redisClient.set(`${NOTIFIED_VERSION_KEY_PREFIX}${version}`, '1', 'EX', 60 * 60 * 24 * 365, 'NX') === 'OK';
	}
}
