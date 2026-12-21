/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import * as Redis from 'ioredis';
import { GlobalModule } from '@/GlobalModule.js';
import { createSharedProducerConnection, QueueModule, SHARED_QUEUE_PRODUCER_CONNECTION } from '@/core/QueueModule.js';

function clientOf(queue: object): unknown {
	return (queue as any).backend.connection._client;
}

describe('QueueModule', () => {
	let app: TestingModule | null = null;

	afterEach(async () => {
		if (app != null) await app.close();
		app = null;
	});

	async function createApp() {
		app = await Test.createTestingModule({
			imports: [GlobalModule, QueueModule],
		}).compile();
		await app.init();
		return app;
	}

	test('shares one producer connection across low-frequency queues only', async () => {
		const moduleRef = await createApp();
		const queues = moduleRef.get(QueueModule);
		const sharedQueues = [
			queues.systemQueue,
			queues.endedPollNotificationQueue,
			queues.postScheduledNoteQueue,
			queues.dbQueue,
			queues.relationshipQueue,
			queues.objectStorageQueue,
			queues.userWebhookDeliverQueue,
			queues.systemWebhookDeliverQueue,
			queues.scheduledNoteDeleteQueue,
			queues.backfillQueue,
			queues.llmQueue,
			queues.truncateAccountQueue,
		];
		const sharedClient = clientOf(queues.systemQueue);

		for (const queue of sharedQueues) {
			expect(clientOf(queue)).toBe(sharedClient);
		}
		expect(clientOf(queues.deliverQueue)).not.toBe(sharedClient);
		expect(clientOf(queues.inboxQueue)).not.toBe(sharedClient);
		expect(clientOf(queues.deliverQueue)).not.toBe(clientOf(queues.inboxQueue));
	});

	test('shared producer connection honors redis url and BullMQ reconnect cadence', () => {
		const connection = createSharedProducerConnection({
			url: 'redis://example.com:6380/2',
			host: 'ignored.example.com',
			port: 6379,
			pass: '',
			keyPrefix: 'ignored:',
			protocol: 2,
			lazyConnect: true,
		});
		try {
			expect(connection.options.host).toBe('example.com');
			expect(connection.options.port).toBe(6380);
			expect(connection.options.db).toBe(2);
			expect(connection.options.keyPrefix).toBe('');
			expect(connection.options.retryStrategy?.(1)).toBe(1000);
			expect(connection.options.retryStrategy?.(10)).toBe(20000);
		} finally {
			connection.disconnect();
		}
	});

	test('shared producer connection preserves disabled reconnection', () => {
		const connection = createSharedProducerConnection({
			host: 'example.com',
			port: 6379,
			pass: '',
			lazyConnect: true,
			retryStrategy: null,
		});
		try {
			expect(connection.options.retryStrategy).toBeNull();
		} finally {
			connection.disconnect();
		}
	});

	test('shared producer connection keeps a configured retry strategy', () => {
		const retryStrategy = () => null;
		const connection = createSharedProducerConnection({
			host: 'example.com',
			port: 6379,
			pass: '',
			lazyConnect: true,
			retryStrategy,
		});
		try {
			expect(connection.options.retryStrategy).toBe(retryStrategy);
		} finally {
			connection.disconnect();
		}
	});

	test('closes every queue before quitting the shared producer connection', async () => {
		const moduleRef = await createApp();
		const queues = moduleRef.get(QueueModule);
		const sharedConnection = moduleRef.get<Redis.Redis>(SHARED_QUEUE_PRODUCER_CONNECTION);
		const allQueues = [
			queues.systemQueue,
			queues.endedPollNotificationQueue,
			queues.postScheduledNoteQueue,
			queues.deliverQueue,
			queues.inboxQueue,
			queues.dbQueue,
			queues.relationshipQueue,
			queues.objectStorageQueue,
			queues.userWebhookDeliverQueue,
			queues.systemWebhookDeliverQueue,
			queues.scheduledNoteDeleteQueue,
			queues.backfillQueue,
			queues.llmQueue,
			queues.truncateAccountQueue,
		];
		let allQueuesClosedWhenQuit = false;
		const originalQuit = sharedConnection.quit.bind(sharedConnection);
		vi.spyOn(sharedConnection, 'quit').mockImplementation(async () => {
			allQueuesClosedWhenQuit = allQueues.every(queue => (queue as any).closed === true);
			return originalQuit();
		});

		await moduleRef.close();
		app = null;

		expect(allQueuesClosedWhenQuit).toBe(true);
		await vi.waitFor(() => {
			expect(sharedConnection.status).toBe('end');
		});
	});
});
