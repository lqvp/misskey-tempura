/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import type { Config } from '@/config.js';
import { defaultContentSecurityPolicy, getContentSecurityPolicy } from '@/server/web/content-security-policy.js';
import { BasePage } from '@/server/web/views/base.js';

describe('content-security-policy', () => {
	test('uses the restrictive default policy', () => {
		const policy = getContentSecurityPolicy(undefined);

		expect(policy).toBe(defaultContentSecurityPolicy);
		expect(policy).toContain("script-src 'self'");
		expect(policy).not.toContain('unsafe-inline');
		expect(policy).not.toContain('unsafe-eval');
		expect(policy).toContain('https://esm.sh');
		expect(policy).toContain("worker-src 'self' blob:");
		expect(policy).toContain("base-uri 'self'");
		expect(policy).toContain("object-src 'none'");
	});

	test('uses the configured policy when present', () => {
		expect(getContentSecurityPolicy("script-src 'self'")).
			toBe("script-src 'self'");
	});

	test('normalizes newlines in a configured policy', () => {
		expect(getContentSecurityPolicy("script-src 'self';\nbase-uri 'self'\n")).
			toBe("script-src 'self'; base-uri 'self'");
	});

	test('base html passes boot data through a non-executable JSON block', async () => {
		const html = await BasePage({
			version: 'test-version',
			config: { url: 'https://misskey.local/' } as Config,
			langs: ['ja-JP'],
			instanceName: 'Misskey',
			icon: null,
			appleTouchIcon: null,
			themeColor: null,
			serverErrorImageUrl: '',
			infoImageUrl: '',
			notFoundImageUrl: '',
			youBlockedImageUrl: '',
			customSplashText: null,
			instanceUrl: 'https://misskey.local/',
			now: 0,
			federationEnabled: true,
			frontendViteFiles: { entryJs: 'scripts/ja-JP.js', css: [], modulePreloads: [] },
			frontendBootloaderCss: null,
			frontendBootloaderHash: 'test-boot-hash',
			frontendEmbedViteFiles: null,
			frontendEmbedBootloaderCss: null,
			frontendEmbedBootloaderHash: null,
		});

		expect(html).toContain('<script type="application/json" id="misskey_boot_config">');
		expect(html).toContain('<script src="/vite/loader/boot.js?v=test-boot-hash"></script>');
		expect(html).not.toContain('const VERSION');
		expect(html).not.toContain('const CLIENT_ENTRY');
		expect(html).not.toMatch(/<script(?![^>]*(?:type="application\/json"|src=))[^>]*>/);

		const bootConfig = html.match(/<script type="application\/json" id="misskey_boot_config">(.*?)<\/script>/)?.[1];
		expect(bootConfig).toBeDefined();
		expect(JSON.parse(bootConfig!)).toEqual({
			version: 'test-version',
			clientEntry: 'scripts/ja-JP.js',
			langs: ['ja-JP'],
		});
	});
});
