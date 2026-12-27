/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import * as Bull from 'bullmq';
import { Redis, type RedisOptions } from 'ioredis';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { baseQueueOptions, QUEUE, queueRedisOptions } from '@/queue/const.js';
import { allSettled } from '@/misc/promise-tracker.js';
import {
	DeliverJobData,
	EndedPollNotificationJobData,
	InboxJobData,
	RelationshipJobData,
	UserWebhookDeliverJobData,
	SystemWebhookDeliverJobData,
	PostScheduledNoteJobData,
	ScheduledNoteDeleteJobData,
	LlmJobData,
} from '../queue/types.js';
import type { Provider } from '@nestjs/common';

export type SystemQueue = Bull.Queue<Record<string, unknown>>;
export type EndedPollNotificationQueue = Bull.Queue<EndedPollNotificationJobData>;
export type PostScheduledNoteQueue = Bull.Queue<PostScheduledNoteJobData>;
export type DeliverQueue = Bull.Queue<DeliverJobData>;
export type InboxQueue = Bull.Queue<InboxJobData>;
export type DbQueue = Bull.Queue;
export type RelationshipQueue = Bull.Queue<RelationshipJobData>;
export type ObjectStorageQueue = Bull.Queue;
export type UserWebhookDeliverQueue = Bull.Queue<UserWebhookDeliverJobData>;
export type SystemWebhookDeliverQueue = Bull.Queue<SystemWebhookDeliverJobData>;
export type ScheduledNoteDeleteQueue = Bull.Queue<ScheduledNoteDeleteJobData>;
export type BackfillQueue = Bull.Queue<Record<string, unknown>>;
export type LlmQueue = Bull.Queue<LlmJobData>;

// 互換用の別名。実体は DI.redisForQueueProducers が提供する共有プロデューサー接続
export const SHARED_QUEUE_PRODUCER_CONNECTION = DI.redisForQueueProducers;

type SharedProducerRedisOptions = Omit<Config['redisForJobQueue'], 'retryStrategy'> & {
	retryStrategy?: Config['redisForJobQueue']['retryStrategy'] | null;
};

export function createSharedProducerConnection(redisForJobQueue: SharedProducerRedisOptions): Redis {
	const { url, ...redisOptions } = redisForJobQueue;
	const options: RedisOptions = {
		...redisOptions,
		keyPrefix: undefined,
		// BullMQ が自分で接続を作るときと同じ再試行間隔に合わせる
		retryStrategy: redisOptions.retryStrategy === undefined ? (times: number) => Math.max(Math.min(Math.exp(times), 20000), 1000) : redisOptions.retryStrategy,
	};
	return url != null ? new Redis(url, options) : new Redis(options);
}

const $redisForQueueProducers: Provider = {
	provide: DI.redisForQueueProducers,
	useFactory: (config: Config) => createSharedProducerConnection(queueRedisOptions(config)),
	inject: [DI.config],
};

const queueProviders: Provider[] = Object.values(QUEUE).map(queueName => {
	// 配送と受信はコマンドが集中するため、それぞれ専用の接続を使う
	// (バースト投入時の Head-of-Line Blocking を避けるため共有プロデューサー接続に含めない)
	const dedicated = queueName === QUEUE.DELIVER || queueName === QUEUE.INBOX;
	return {
		provide: `queue:${queueName}`,
		useFactory: (config: Config, connection?: Redis) => new Bull.Queue(queueName, baseQueueOptions(config, queueName, connection)),
		inject: dedicated ? [DI.config] : [DI.config, DI.redisForQueueProducers],
	};
});

@Module({
	providers: [$redisForQueueProducers, ...queueProviders],
	exports: queueProviders,
})
export class QueueModule implements OnApplicationShutdown {
	private closing?: Promise<void>;

	constructor(
		@Inject(DI.redisForQueueProducers) private readonly sharedConnection: Redis,
		@Inject('queue:system') public systemQueue: SystemQueue,
		@Inject('queue:endedPollNotification') public endedPollNotificationQueue: EndedPollNotificationQueue,
		@Inject('queue:postScheduledNote') public postScheduledNoteQueue: PostScheduledNoteQueue,
		@Inject('queue:deliver') public deliverQueue: DeliverQueue,
		@Inject('queue:inbox') public inboxQueue: InboxQueue,
		@Inject('queue:db') public dbQueue: DbQueue,
		@Inject('queue:relationship') public relationshipQueue: RelationshipQueue,
		@Inject('queue:objectStorage') public objectStorageQueue: ObjectStorageQueue,
		@Inject('queue:userWebhookDeliver') public userWebhookDeliverQueue: UserWebhookDeliverQueue,
		@Inject('queue:systemWebhookDeliver') public systemWebhookDeliverQueue: SystemWebhookDeliverQueue,
		@Inject('queue:scheduledNoteDelete') public scheduledNoteDeleteQueue: ScheduledNoteDeleteQueue,
		@Inject('queue:backfill') public backfillQueue: BackfillQueue,
		@Inject('queue:llm') public llmQueue: LlmQueue,
		@Inject('queue:truncateAccount') public truncateAccountQueue: Bull.Queue,
	) {}

	public dispose(): Promise<void> {
		return this.closing ??= this.closeQueues();
	}

	private async closeQueues(): Promise<void> {
		// Wait for all potential queue jobs
		await allSettled();
		// And then close all queues
		const results = await Promise.allSettled([
			this.systemQueue.close(),
			this.endedPollNotificationQueue.close(),
			this.postScheduledNoteQueue.close(),
			this.deliverQueue.close(),
			this.inboxQueue.close(),
			this.dbQueue.close(),
			this.relationshipQueue.close(),
			this.objectStorageQueue.close(),
			this.userWebhookDeliverQueue.close(),
			this.systemWebhookDeliverQueue.close(),
			this.scheduledNoteDeleteQueue.close(),
			this.backfillQueue.close(),
			this.llmQueue.close(),
			this.truncateAccountQueue.close(),
		]);

		// BullMQ は外部から渡された接続を閉じない。再接続中は QUIT を待たずに切断
		if (this.sharedConnection.status === 'ready') {
			await this.sharedConnection.quit();
		} else if (this.sharedConnection.status !== 'end') {
			this.sharedConnection.disconnect();
		}

		const failure = results.find(result => result.status === 'rejected');
		if (failure) throw failure.reason;
	}

	async onApplicationShutdown(signal: string): Promise<void> {
		await this.dispose();
	}
}
