/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { UtilityService } from '@/core/UtilityService.js';
import type { Config } from '@/config.js';
import type { MiMeta } from '@/models/Meta.js';

function createUtilityService(meta?: Partial<MiMeta>): UtilityService {
	return new UtilityService(
		{ host: 'misskey.example' } as Config,
		{
			blockedHosts: [],
			silencedHosts: [],
			mediaSilencedHosts: [],
			federation: 'all',
			federationHosts: [],
			...meta,
		} as MiMeta,
	);
}

describe('UtilityService host matching', () => {
	test('ブロック対象の大文字小文字・末尾ドット・IDN表記を正規化して判定する', () => {
		const service = createUtilityService();

		expect(service.isBlockedHost(['Example.COM.'], 'example.com')).toBe(true);
		expect(service.isBlockedHost(['example.com'], 'EXAMPLE.COM.')).toBe(true);
		expect(service.isBlockedHost(['例え.jp'], 'xn--r8jz45g.jp')).toBe(true);
		expect(service.isBlockedHost(['example.com'], 'sub.example.com')).toBe(true);
		expect(service.isBlockedHost(['example.com'], 'badexample.com')).toBe(false);
	});

	test('ブロック判定ではポート違いを回避に使えない', () => {
		const service = createUtilityService();

		expect(service.isBlockedHost(['evil.example'], 'evil.example:8443')).toBe(true);
		expect(service.isBlockedHost(['evil.example:8443'], 'evil.example')).toBe(true);
	});

	test('メディア隔離はポートを正規化するがサブドメインには広げない', () => {
		const service = createUtilityService();

		expect(service.isMediaSilencedHost(['media.example:8443'], 'media.example')).toBe(true);
		expect(service.isMediaSilencedHost(['media.example'], 'sub.media.example')).toBe(false);
	});

	test('連合許可リストでも同じ正規化を使う', () => {
		const service = createUtilityService({
			federation: 'specified',
			federationHosts: ['Allowed.Example.'],
		});

		expect(service.isFederationAllowedHost('allowed.example:8443')).toBe(true);
		expect(service.isFederationAllowedHost('other.example')).toBe(false);
	});

	test('自ホスト判定ではポートを保持する', () => {
		const service = createUtilityService();

		expect(service.isSelfHost('MISSKEY.EXAMPLE.')).toBe(true);
		expect(service.isSelfHost('misskey.example:8443')).toBe(false);
	});
});
