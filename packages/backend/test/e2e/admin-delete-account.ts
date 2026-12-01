/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'node:assert';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { MiModerationLog, MiUser } from '@/models/_.js';
import { api, initTestDb, signup, startJobQueue } from '../utils.js';
import type { INestApplicationContext } from '@nestjs/common';
import type * as misskey from 'misskey-js';

describe('admin/delete-account', () => {
	let queue: INestApplicationContext;
	let root: misskey.entities.SignupResponse;

	beforeAll(async () => {
		queue = await startJobQueue();
		// 最初のユーザーは root になる
		root = await signup({ username: 'delete_account_root' });
		await waitForRootUserId(root, root.id);
	}, 1000 * 60 * 2);

	afterAll(async () => {
		await queue.close();
	});

	async function waitForRootUserId(user: misskey.entities.SignupResponse, expected: string): Promise<void> {
		for (let i = 0; i < 1000; i++) {
			const res = await api('admin/meta', {}, user);
			if (res.status === 200 && res.body.rootUserId === expected) return;
			await new Promise(x => setTimeout(x, 10));
		}
		assert.fail('timed out waiting for root user id');
	}

	test('退会してもモデレーションログはsystem.actorへ付け替えられて残る', async () => {
		const target = await signup({ username: 'delete_modlog_target' });
		const db = await initTestDb(true);
		try {
			const logRepository = db.getRepository(MiModerationLog);
			const userRepository = db.getRepository(MiUser);
			await logRepository.insert({
				id: 'modlogpreservation00000001',
				userId: target.id,
				type: 'updateServerSettings',
				info: {},
			});

			const res = await api('admin/delete-account', { userId: target.id }, root);
			assert.strictEqual(res.status, 204);

			let log: MiModerationLog | null = null;
			let deletedUser: MiUser | null = null;
			for (let i = 0; i < 100; i++) {
				log = await logRepository.findOneBy({ id: 'modlogpreservation00000001' });
				deletedUser = await userRepository.findOneBy({ id: target.id });
				if (log != null && log.userId !== target.id && deletedUser == null) break;
				await new Promise(x => setTimeout(x, 50));
			}

			assert.ok(log);
			assert.strictEqual(deletedUser, null);
			assert.notStrictEqual(log.userId, target.id);
			assert.strictEqual(log.info.originalModeratorId, target.id);
			assert.strictEqual(log.info.originalModeratorUsername, target.username);
			assert.strictEqual(log.info.originalModeratorHost, null);

			const actor = await userRepository.findOneByOrFail({ id: log.userId });
			assert.strictEqual(actor.username, 'system.actor');

			const filtered = await api('admin/show-moderation-logs', { userId: target.id, type: 'updateServerSettings', limit: 100 }, root);
			assert.strictEqual(filtered.status, 200);
			assert.ok((filtered.body as Array<{ id: string }>).some(x => x.id === 'modlogpreservation00000001'));
		} finally {
			await db.destroy();
		}
	});
});
