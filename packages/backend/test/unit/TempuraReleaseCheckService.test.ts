/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { extractTempuraVersion, selectLatestRelease, TempuraReleaseCheckService } from '../../src/core/TempuraReleaseCheckService.js';

describe('TempuraReleaseCheckService', () => {
	describe('extractTempuraVersion', () => {
		test('extracts stable and development tempura versions', () => {
			expect(extractTempuraVersion('2026.12.0-tempura-2.0.30')).toBe('2.0.30');
			expect(extractTempuraVersion('2026.12.0-tempura-2.0.31-dev')).toBe('2.0.31-dev');
			expect(extractTempuraVersion('2026.12.0-tempura-2.0.31-dev-ririca.0')).toBe('2.0.31-dev-ririca.0');
		});

		test('returns null for non-tempura or invalid versions', () => {
			expect(extractTempuraVersion('2026.12.0')).toBeNull();
			expect(extractTempuraVersion('2026.12.0-tempura-dev')).toBeNull();
		});
	});

	describe('selectLatestRelease', () => {
		const releases = [{
			tag_name: 'v2.0.31-dev',
			html_url: 'https://example.com/dev',
			prerelease: true,
			draft: false,
		}, {
			tag_name: 'v2.0.30',
			html_url: 'https://example.com/stable',
			prerelease: false,
			draft: false,
		}, {
			tag_name: 'v2.0.29',
			html_url: 'https://example.com/old',
			prerelease: false,
			draft: false,
		}];

		test('stable channel ignores prereleases', () => {
			expect(selectLatestRelease(releases, false)).toEqual({
				version: '2.0.30',
				releaseUrl: 'https://example.com/stable',
				prerelease: false,
			});
		});

		test('development channel includes prereleases', () => {
			expect(selectLatestRelease(releases, true)).toEqual({
				version: '2.0.31-dev',
				releaseUrl: 'https://example.com/dev',
				prerelease: true,
			});
		});

		test('ignores drafts and malformed tags', () => {
			expect(selectLatestRelease([{
				tag_name: 'v9.9.9',
				prerelease: false,
				draft: true,
			}, {
				tag_name: 'not-a-version',
				prerelease: false,
				draft: false,
			}], false)).toBeNull();
		});
	});

	describe('getState', () => {
		const createService = (packageVersion = '2026.12.0-tempura-2.0.32', httpRequestService: { getHtml: ReturnType<typeof vi.fn> } = { getHtml: vi.fn() }) => {
			const redis = {
				get: vi.fn(),
				set: vi.fn(),
			};
			const config = { packageVersion };
			const service = new TempuraReleaseCheckService(
				config as any,
				redis as any,
				httpRequestService as any,
			);
			return { service, redis, config, httpRequestService };
		};

		const state = (currentVersion: string, status: 'latest' | 'outdated' | 'unknown', checkedAt = '2026-12-22T11:39:48.271Z') => ({
			status,
			currentVersion,
			latestVersion: status === 'unknown' ? null : status === 'outdated' ? '2.0.32' : currentVersion,
			releaseUrl: status === 'unknown' ? null : 'https://github.com/lqvp/misskey-tempura/releases/tag/v2.0.32',
			checkedAt,
		});

		test('ignores a state saved by the previous version and immediately picks up a fresh state', async () => {
			const { service, redis } = createService();

			redis.get.mockResolvedValueOnce(JSON.stringify(state('2.0.31', 'outdated')));
			await expect(service.getState()).resolves.toEqual({
				status: 'unknown',
				currentVersion: '2.0.32',
				latestVersion: null,
				releaseUrl: null,
				checkedAt: null,
			});

			redis.get.mockResolvedValueOnce(JSON.stringify(state('2.0.32', 'latest')));
			await expect(service.getState()).resolves.toEqual(state('2.0.32', 'latest'));
			expect(redis.get).toHaveBeenCalledTimes(2);
		});

		test('does not reuse a memory-cached state whose currentVersion differs from the package version', async () => {
			const { service, redis, config } = createService('2026.12.0-tempura-2.0.31');

			redis.get.mockResolvedValueOnce(JSON.stringify(state('2.0.31', 'latest')));
			await expect(service.getState()).resolves.toEqual(state('2.0.31', 'latest'));

			config.packageVersion = '2026.12.0-tempura-2.0.32';
			redis.get.mockResolvedValueOnce(JSON.stringify(state('2.0.31', 'outdated')));
			await expect(service.getState()).resolves.toEqual({
				status: 'unknown',
				currentVersion: '2.0.32',
				latestVersion: null,
				releaseUrl: null,
				checkedAt: null,
			});

			redis.get.mockResolvedValueOnce(JSON.stringify(state('2.0.32', 'latest')));
			await expect(service.getState()).resolves.toEqual(state('2.0.32', 'latest'));
			expect(redis.get).toHaveBeenCalledTimes(3);
		});

		test('caches an unknown state only for the short negative TTL', async () => {
			vi.useFakeTimers();
			try {
				const { service, redis } = createService();

				redis.get.mockResolvedValueOnce(JSON.stringify(state('2.0.32', 'unknown', '2026-12-22T11:39:48.271Z')));
				const unknownState = {
					status: 'unknown',
					currentVersion: '2.0.32',
					latestVersion: null,
					releaseUrl: null,
					checkedAt: '2026-12-22T11:39:48.271Z',
				};
				await expect(service.getState()).resolves.toEqual(unknownState);
				await expect(service.getState()).resolves.toEqual(unknownState);
				expect(redis.get).toHaveBeenCalledTimes(1);

				vi.advanceTimersByTime(10 * 1000 + 1);
				redis.get.mockResolvedValueOnce(JSON.stringify(state('2.0.32', 'latest')));
				await expect(service.getState()).resolves.toEqual(state('2.0.32', 'latest'));
				expect(redis.get).toHaveBeenCalledTimes(2);
			} finally {
				vi.useRealTimers();
			}
		});

		test('caches a current-version state until the TTL expires', async () => {
			vi.useFakeTimers();
			try {
				const { service, redis } = createService();

				redis.get.mockResolvedValueOnce(JSON.stringify(state('2.0.32', 'latest')));
				await expect(service.getState()).resolves.toEqual(state('2.0.32', 'latest'));
				await expect(service.getState()).resolves.toEqual(state('2.0.32', 'latest'));
				expect(redis.get).toHaveBeenCalledTimes(1);

				vi.advanceTimersByTime(5 * 60 * 1000 + 1);
				redis.get.mockResolvedValueOnce(JSON.stringify(state('2.0.32', 'latest')));
				await expect(service.getState()).resolves.toEqual(state('2.0.32', 'latest'));
				expect(redis.get).toHaveBeenCalledTimes(2);
			} finally {
				vi.useRealTimers();
			}
		});

		test('returns unknown when no state exists and picks up a state written later', async () => {
			const { service, redis } = createService();

			redis.get.mockResolvedValueOnce(null);
			await expect(service.getState()).resolves.toEqual({
				status: 'unknown',
				currentVersion: '2.0.32',
				latestVersion: null,
				releaseUrl: null,
				checkedAt: null,
			});

			redis.get.mockResolvedValueOnce(JSON.stringify(state('2.0.32', 'latest')));
			await expect(service.getState()).resolves.toEqual(state('2.0.32', 'latest'));
			expect(redis.get).toHaveBeenCalledTimes(2);
		});

		test('caches an unknown state briefly when Redis fails', async () => {
			vi.useFakeTimers();
			try {
				const { service, redis } = createService();

				redis.get.mockRejectedValueOnce(new Error('Redis unavailable'));
				const unknownState = {
					status: 'unknown',
					currentVersion: '2.0.32',
					latestVersion: null,
					releaseUrl: null,
					checkedAt: null,
				};
				await expect(service.getState()).resolves.toEqual(unknownState);
				await expect(service.getState()).resolves.toEqual(unknownState);
				expect(redis.get).toHaveBeenCalledTimes(1);

				vi.advanceTimersByTime(10 * 1000 + 1);
				redis.get.mockResolvedValueOnce(JSON.stringify(state('2.0.32', 'latest')));
				await expect(service.getState()).resolves.toEqual(state('2.0.32', 'latest'));
				expect(redis.get).toHaveBeenCalledTimes(2);
			} finally {
				vi.useRealTimers();
			}
		});

		test('returns unknown without caching for malformed or invalid state', async () => {
			const { service, redis } = createService();

			redis.get.mockResolvedValueOnce('not-json');
			await expect(service.getState()).resolves.toMatchObject({ status: 'unknown' });
			redis.get.mockResolvedValueOnce(JSON.stringify({ status: 'bogus' }));
			await expect(service.getState()).resolves.toMatchObject({ status: 'unknown' });
			redis.get.mockResolvedValueOnce(JSON.stringify(state('2.0.32', 'latest')));
			await expect(service.getState()).resolves.toEqual(state('2.0.32', 'latest'));
			expect(redis.get).toHaveBeenCalledTimes(3);
		});

		test('caches a failed check result only briefly', async () => {
			vi.useFakeTimers();
			try {
				const httpRequestService = { getHtml: vi.fn().mockRejectedValue(new Error('GitHub unavailable')) };
				const { service, redis } = createService('2026.12.0-tempura-2.0.32', httpRequestService);

				const failed = await service.checkNow();
				expect(failed.status).toBe('unknown');
				expect(failed.currentVersion).toBe('2.0.32');
				expect(redis.set).toHaveBeenCalledWith('tempuraReleaseCheck:state', JSON.stringify(failed));
				await expect(service.getState()).resolves.toEqual(failed);
				expect(redis.get).not.toHaveBeenCalled();

				vi.advanceTimersByTime(10 * 1000 + 1);
				redis.get.mockResolvedValueOnce(JSON.stringify(state('2.0.32', 'latest')));
				await expect(service.getState()).resolves.toEqual(state('2.0.32', 'latest'));
				expect(redis.get).toHaveBeenCalledTimes(1);
			} finally {
				vi.useRealTimers();
			}
		});

		test('keeps a state saved while a Redis read is in flight', async () => {
			const httpRequestService = { getHtml: vi.fn().mockRejectedValue(new Error('GitHub unavailable')) };
			const { service, redis } = createService('2026.12.0-tempura-2.0.32', httpRequestService);

			let resolveGet!: (value: string | null) => void;
			redis.get.mockImplementationOnce(() => new Promise<string | null>((resolve) => {
				resolveGet = resolve;
			}));

			const pending = service.getState();
			await service.checkNow();
			resolveGet(null);
			await expect(pending).resolves.toMatchObject({ status: 'unknown' });
			await expect(service.getState()).resolves.toMatchObject({ status: 'unknown' });
			expect(redis.get).toHaveBeenCalledTimes(1);
		});
	});
});
