/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Redis from 'ioredis';
import Parser from 'rss-parser';
import semver from 'semver';
import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { bindThis } from '@/decorators.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';

const STATE_KEY = 'tempuraReleaseCheck:state';
const NOTIFIED_VERSION_KEY_PREFIX = 'tempuraReleaseCheck:notified:';
const MEMORY_CACHE_LIFETIME = 1000 * 60 * 5;
const UNKNOWN_MEMORY_CACHE_LIFETIME = 1000 * 10;
// 未認証の GitHub REST API は共有 IP で rate limit されやすいため Atom feed を使う
const RELEASES_FEED_URL = 'https://github.com/lqvp/misskey-tempura/releases.atom';

export type TempuraUpdateStatus = 'latest' | 'outdated' | 'unknown';

export type TempuraReleaseCheckState = {
	status: TempuraUpdateStatus;
	currentVersion: string | null;
	latestVersion: string | null;
	releaseUrl: string | null;
	checkedAt: string | null;
};

export type TempuraReleaseInfo = {
	version: string;
	releaseUrl: string | null;
	prerelease: boolean;
};

type GitHubRelease = {
	tag_name?: unknown;
	html_url?: unknown;
	prerelease?: unknown;
	draft?: unknown;
};

export function extractTempuraVersion(version: string): string | null {
	const marker = '-tempura-';
	const markerIndex = version.indexOf(marker);
	if (markerIndex < 0) return null;
	return semver.valid(version.slice(markerIndex + marker.length));
}

export function selectLatestRelease(releases: GitHubRelease[], includePrereleases: boolean): TempuraReleaseInfo | null {
	let latest: TempuraReleaseInfo | null = null;

	for (const release of releases) {
		if (release.draft === true || typeof release.tag_name !== 'string') continue;

		const version = semver.valid(release.tag_name.replace(/^v/, ''));
		if (version == null) continue;

		const prerelease = semver.prerelease(version) != null;
		if (prerelease && !includePrereleases) continue;
		if (latest == null || semver.gt(version, latest.version)) {
			latest = {
				version,
				releaseUrl: typeof release.html_url === 'string' ? release.html_url : null,
				prerelease,
			};
		}
	}

	return latest;
}

function isState(value: unknown): value is TempuraReleaseCheckState {
	if (typeof value !== 'object' || value == null) return false;
	const state = value as Partial<TempuraReleaseCheckState>;
	return (state.status === 'latest' || state.status === 'outdated' || state.status === 'unknown') &&
		(typeof state.currentVersion === 'string' || state.currentVersion === null) &&
		(typeof state.latestVersion === 'string' || state.latestVersion === null) &&
		(typeof state.releaseUrl === 'string' || state.releaseUrl === null) &&
		(typeof state.checkedAt === 'string' || state.checkedAt === null);
}

@Injectable()
export class TempuraReleaseCheckService {
	private memoryCache: TempuraReleaseCheckState | null = null;
	private memoryCacheAt = 0;

	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.redis)
		private redisClient: Redis.Redis,

		private httpRequestService: HttpRequestService,
	) {}

	private unknownState(checkedAt: string | null = null): TempuraReleaseCheckState {
		return {
			status: 'unknown',
			currentVersion: extractTempuraVersion(this.config.packageVersion),
			latestVersion: null,
			releaseUrl: null,
			checkedAt,
		};
	}

	@bindThis
	public async getState(): Promise<TempuraReleaseCheckState> {
		const currentVersion = extractTempuraVersion(this.config.packageVersion);
		const cacheAge = Date.now() - this.memoryCacheAt;
		if (currentVersion != null && this.memoryCache != null && this.memoryCache.currentVersion === currentVersion) {
			if (this.memoryCache.status === 'unknown') {
				if (cacheAge < UNKNOWN_MEMORY_CACHE_LIFETIME) return this.memoryCache;
			} else if (cacheAge < MEMORY_CACHE_LIFETIME) {
				return this.memoryCache;
			}
		}

		let raw: string | null;
		try {
			raw = await this.redisClient.get(STATE_KEY);
		} catch {
			// Redis 障害時は meta 応答を落とさず unknown として扱う。
			// 全リクエストで Redis を叩き続けないよう、unknown だけ短時間キャッシュする。
			const state = this.unknownState();
			this.memoryCache = state;
			this.memoryCacheAt = Date.now();
			return state;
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
				this.memoryCache = parsed;
				this.memoryCacheAt = Date.now();
				return parsed;
			}
		}

		// state がまだ無い場合や旧バージョン・不正な state の場合はキャッシュしない。
		// バックグラウンドチェックが Redis を更新したあと、別プロセスの /api/meta も
		// 次のリクエストから拾えるようにする。
		this.memoryCache = null;
		this.memoryCacheAt = 0;
		return this.unknownState();
	}

	private async saveState(state: TempuraReleaseCheckState): Promise<void> {
		this.memoryCache = state;
		this.memoryCacheAt = Date.now();
		await this.redisClient.set(STATE_KEY, JSON.stringify(state));
	}

	@bindThis
	public async checkNow(): Promise<TempuraReleaseCheckState> {
		const checkedAt = new Date().toISOString();
		const currentVersion = extractTempuraVersion(this.config.packageVersion);
		if (currentVersion == null) {
			const state = this.unknownState(checkedAt);
			await this.saveState(state);
			return state;
		}

		try {
			const feedXml = await this.httpRequestService.getHtml(RELEASES_FEED_URL, 'application/atom+xml, application/xml;q=0.9, */*;q=0.8');
			const feed = await new Parser().parseString(feedXml);
			const releases: GitHubRelease[] = [];
			for (const item of feed.items) {
				if (typeof item.link !== 'string') continue;
				const tagPath = item.link.match(/\/releases\/tag\/([^?#]+)/)?.[1];
				if (tagPath == null) continue;
				try {
					releases.push({
						tag_name: decodeURIComponent(tagPath),
						html_url: item.link,
						draft: false,
					});
				} catch {
					// ignore malformed tag names
				}
			}

			const includePrereleases = semver.prerelease(currentVersion) != null;
			const latestRelease = selectLatestRelease(releases, includePrereleases);
			if (latestRelease == null) throw new Error('No matching Misskey-tempura release');

			const state: TempuraReleaseCheckState = {
				status: semver.lt(currentVersion, latestRelease.version) ? 'outdated' : 'latest',
				currentVersion,
				latestVersion: latestRelease.version,
				releaseUrl: latestRelease.releaseUrl ?? 'https://github.com/lqvp/misskey-tempura/releases',
				checkedAt,
			};
			await this.saveState(state);
			return state;
		} catch {
			const state: TempuraReleaseCheckState = {
				status: 'unknown',
				currentVersion,
				latestVersion: null,
				releaseUrl: null,
				checkedAt,
			};
			await this.saveState(state);
			return state;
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
