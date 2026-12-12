/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as assert from 'assert';
import { describe, test, vi } from 'vitest';
import { BackfillRemoteAvatarDecorationMetadataProcessorService } from '@/queue/processors/BackfillRemoteAvatarDecorationMetadataProcessorService.js';
import type { MiAvatarDecoration } from '@/models/_.js';

function createService(pending: MiAvatarDecoration[]) {
	const avatarDecorationService = {
		listPendingRemoteAvatarDecorations: vi.fn().mockResolvedValue(pending),
		syncRemoteAvatarDecorationMetadata: vi.fn().mockResolvedValue(1),
	};
	const logger = {
		succ: vi.fn(),
		warn: vi.fn(),
	};
	const queueLoggerService = {
		logger: {
			createSubLogger: () => logger,
		},
	};
	const utilityService = {
		isFederationAllowedHost: vi.fn().mockReturnValue(true),
	};

	const service = new BackfillRemoteAvatarDecorationMetadataProcessorService(
		avatarDecorationService as any,
		{} as any,
		queueLoggerService as any,
		utilityService as any,
	);

	return { service, avatarDecorationService, utilityService, logger };
}

function decoration(id: string, host: string): MiAvatarDecoration {
	return {
		id,
		host,
		isRemoteMetadataPending: true,
	} as MiAvatarDecoration;
}

describe('BackfillRemoteAvatarDecorationMetadataProcessorService', () => {
	test('pending decorations を host ごとに同期する', async () => {
		const { service, avatarDecorationService, logger } = createService([
			decoration('deco1', 'a.test'),
			decoration('deco2', 'a.test'),
			decoration('deco3', 'b.test'),
		]);

		await service.process();

		assert.strictEqual(avatarDecorationService.syncRemoteAvatarDecorationMetadata.mock.calls.length, 2);
		assert.deepStrictEqual(avatarDecorationService.syncRemoteAvatarDecorationMetadata.mock.calls.map(([host]) => host).sort(), ['a.test', 'b.test']);
		assert.strictEqual(avatarDecorationService.syncRemoteAvatarDecorationMetadata.mock.calls.find(([host]) => host === 'a.test')?.[1].length, 2);
		assert.match(logger.succ.mock.calls[0][0], /updated=2/);
	});

	test('連合が拒否されたホストへは照会しない', async () => {
		const { service, avatarDecorationService, utilityService } = createService([
			decoration('deco1', 'blocked.test'),
		]);
		utilityService.isFederationAllowedHost.mockReturnValue(false);

		await service.process();

		assert.strictEqual(avatarDecorationService.syncRemoteAvatarDecorationMetadata.mock.calls.length, 0);
	});

	test('一部ホストの失敗でも他ホストを処理した後に例外を再送出する', async () => {
		const { service, avatarDecorationService } = createService([
			decoration('deco1', 'failed.test'),
			decoration('deco2', 'ok.test'),
		]);
		avatarDecorationService.syncRemoteAvatarDecorationMetadata.mockImplementation(async (host: string) => {
			if (host === 'failed.test') throw new Error('database timeout');
			return 1;
		});

		await assert.rejects(service.process(), /failed\.test/);

		assert.deepStrictEqual(avatarDecorationService.syncRemoteAvatarDecorationMetadata.mock.calls.map(([host]) => host).sort(), ['failed.test', 'ok.test']);
	});
});
