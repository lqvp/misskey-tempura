/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { extractTempuraVersion, selectLatestRelease } from '../../src/core/TempuraReleaseCheckService.js';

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
});
