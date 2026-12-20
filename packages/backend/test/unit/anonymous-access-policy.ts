/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as assert from 'assert';
import { describe, test } from 'vitest';
import endpoints from '@/server/api/endpoints.js';
import { anonymousAccessSettingsRegistry } from '@/misc/anonymous-access-settings.js';
import { AnonymousAccessPolicyService } from '@/core/AnonymousAccessPolicyService.js';
import type { MiMeta } from '@/models/_.js';

describe('anonymous access policy registry', () => {
	const endpointsByName = new Map(endpoints.map(endpoint => [endpoint.name, endpoint]));

	test('registry の endpoint 参照と中央ゲート宣言が一致する', () => {
		for (const setting of anonymousAccessSettingsRegistry.entries) {
			assert.ok(setting.usages.length > 0, `${setting.key} has no usage`);
			for (const usage of setting.usages) {
				const endpoint = endpointsByName.get(usage.endpoint);
				assert.ok(endpoint, `${usage.endpoint} does not exist`);

				if (usage.deny.type === 'custom') {
					continue;
				}

				assert.deepStrictEqual(endpoint.meta.anonymousAccess, {
					flag: setting.key,
					deny: usage.deny,
				}, `${usage.endpoint} anonymousAccess`);
			}
		}
	});

	test('中央ゲート宣言は registry に登録済みでエラー定義を参照できる', () => {
		for (const endpoint of endpoints) {
			const access = endpoint.meta.anonymousAccess;
			if (access == null) continue;

			const setting = anonymousAccessSettingsRegistry.entries.find(setting => setting.key === access.flag);
			assert.ok(setting, `${endpoint.name} uses unknown flag ${access.flag}`);
			const usage = setting.usages.find(usage => usage.endpoint === endpoint.name);
			assert.ok(usage, `${endpoint.name} is not registered as a usage of ${access.flag}`);
			assert.deepStrictEqual(access.deny, usage.deny, `${endpoint.name} deny`);

			assert.notStrictEqual(endpoint.meta.requireFile, true, `${endpoint.name} cannot combine central anonymous gate with file upload cleanup`);
			if (access.deny.type === 'apiError') {
				assert.ok(endpoint.meta.errors?.[access.deny.error], `${endpoint.name} lacks error ${access.deny.error}`);
			}
		}
	});

	test('匿名GETできる対象は設定変更が残らないようno-storeにする', () => {
		for (const setting of anonymousAccessSettingsRegistry.entries) {
			for (const usage of setting.usages) {
				const endpoint = endpointsByName.get(usage.endpoint);
				assert.ok(endpoint, `${usage.endpoint} does not exist`);
				if (endpoint.meta.allowGet) {
					assert.strictEqual(endpoint.meta.noStoreWhenAnonymous, true, `${usage.endpoint} must be no-store for anonymous GET`);
				}
			}
		}
	});
});

describe('AnonymousAccessPolicyService', () => {
	test('匿名系viewerだけをflagで止め、local userと検証済みremote APは通す', async () => {
		let fetchedNoCache = false;
		const service = new AnonymousAccessPolicyService({
			fetch: async (noCache = false) => {
				fetchedNoCache = noCache;
				return { allowAnonymousNotes: false } as MiMeta;
			},
		} as any);

		assert.strictEqual(await service.canUseEndpoint('allowAnonymousNotes', { kind: 'anonymousWeb' }), false);
		assert.strictEqual(fetchedNoCache, true);
		assert.strictEqual(await service.canUseEndpoint('allowAnonymousNotes', { kind: 'unsignedRemoteAp' }), false);
		assert.strictEqual(await service.canUseEndpoint('allowAnonymousNotes', { kind: 'localUser', userId: 'user' }), true);
		assert.strictEqual(await service.canUseEndpoint('allowAnonymousNotes', { kind: 'verifiedRemoteAp' }), true);
		assert.strictEqual(await service.canUseEndpoint('allowAnonymousNotes', { kind: 'system' }), true);
	});
});
