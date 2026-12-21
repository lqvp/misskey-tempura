/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import * as Bull from 'bullmq';
import * as Redis from 'ioredis';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { baseQueueOptions, QUEUE } from '@/queue/const.js';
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

export const SHARED_QUEUE_PRODUCER_CONNECTION = 'queue:sharedProducerConnection';

function createQueue<T extends object>(queueName: string, config: Config, connection?: Redis.Redis): Bull.Queue<T> {
	const options = baseQueueOptions(config, queueName);
	if (connection != null) options.connection = connection;
	return new Bull.Queue<T>(queueName, options);
}

type SharedProducerRedisOptions = Omit<Config['redisForJobQueue'], 'retryStrategy'> & {
	retryStrategy?: Config['redisForJobQueue']['retryStrategy'] | null;
};

export function createSharedProducerConnection(redisForJobQueue: SharedProducerRedisOptions): Redis.Redis {
	const { url, ...redisOptions } = redisForJobQueue;
	const options: Redis.RedisOptions = {
		...redisOptions,
		keyPrefix: undefined,
		// BullMQ が自分で接続を作るときと同じ再試行間隔に合わせる
		retryStrategy: redisOptions.retryStrategy === undefined ? (times: number) => Math.max(Math.min(Math.exp(times), 20000), 1000) : redisOptions.retryStrategy,
	};
	return url != null ? new Redis.Redis(url, options) : new Redis.Redis(options);
}

const $sharedProducerConnection: Provider = {
	provide: SHARED_QUEUE_PRODUCER_CONNECTION,
	useFactory: (config: Config) => createSharedProducerConnection(config.redisForJobQueue),
	inject: [DI.config],
};

function createSharedQueueProvider<T extends object>(provide: string, queueName: string): Provider {
	return {
		provide,
		useFactory: (config: Config, connection: Redis.Redis) => createQueue<T>(queueName, config, connection),
		inject: [DI.config, SHARED_QUEUE_PRODUCER_CONNECTION],
	};
}

const $system = createSharedQueueProvider<Record<string, unknown>>('queue:system', QUEUE.SYSTEM);
const $endedPollNotification = createSharedQueueProvider<EndedPollNotificationJobData>('queue:endedPollNotification', QUEUE.ENDED_POLL_NOTIFICATION);
const $postScheduledNote = createSharedQueueProvider<PostScheduledNoteJobData>('queue:postScheduledNote', QUEUE.POST_SCHEDULED_NOTE);
const $db = createSharedQueueProvider<Record<string, unknown>>('queue:db', QUEUE.DB);
const $relationship = createSharedQueueProvider<RelationshipJobData>('queue:relationship', QUEUE.RELATIONSHIP);
const $objectStorage = createSharedQueueProvider<Record<string, unknown>>('queue:objectStorage', QUEUE.OBJECT_STORAGE);
const $userWebhookDeliver = createSharedQueueProvider<UserWebhookDeliverJobData>('queue:userWebhookDeliver', QUEUE.USER_WEBHOOK_DELIVER);
const $systemWebhookDeliver = createSharedQueueProvider<SystemWebhookDeliverJobData>('queue:systemWebhookDeliver', QUEUE.SYSTEM_WEBHOOK_DELIVER);
const $llm = createSharedQueueProvider<LlmJobData>('queue:llm', QUEUE.LLM);
const $scheduledNoteDeleted = createSharedQueueProvider<ScheduledNoteDeleteJobData>('queue:scheduledNoteDelete', QUEUE.SCHEDULED_NOTE_DELETE);
const $backfill = createSharedQueueProvider<Record<string, unknown>>('queue:backfill', QUEUE.BACKFILL);
const $truncateAccount = createSharedQueueProvider<object>('queue:truncateAccount', QUEUE.TRUNCATE_ACCOUNT);

// deliver/inbox はバースト投入時の Head-of-Line Blocking を避けるため共有接続に含めない
const $deliver: Provider = {
	provide: 'queue:deliver',
	useFactory: (config: Config) => createQueue<DeliverJobData>(QUEUE.DELIVER, config),
	inject: [DI.config],
};

const $inbox: Provider = {
	provide: 'queue:inbox',
	useFactory: (config: Config) => createQueue<InboxJobData>(QUEUE.INBOX, config),
	inject: [DI.config],
};

@Module({
	imports: [
	],
	providers: [
		$sharedProducerConnection,
		$system,
		$endedPollNotification,
		$postScheduledNote,
		$deliver,
		$inbox,
		$db,
		$relationship,
		$objectStorage,
		$userWebhookDeliver,
		$systemWebhookDeliver,
		$scheduledNoteDeleted,
		$backfill,
		$llm,
		$truncateAccount,
	],
	exports: [
		$system,
		$endedPollNotification,
		$postScheduledNote,
		$deliver,
		$inbox,
		$db,
		$relationship,
		$objectStorage,
		$userWebhookDeliver,
		$systemWebhookDeliver,
		$scheduledNoteDeleted,
		$backfill,
		$truncateAccount,
		$llm,
	],
})
export class QueueModule implements OnApplicationShutdown {
	constructor(
		@Inject(SHARED_QUEUE_PRODUCER_CONNECTION) private sharedProducerConnection: Redis.Redis,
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

	public async dispose(): Promise<void> {
		// Wait for all potential queue jobs
		await allSettled();
		// And then close all queues
		await Promise.all([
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
		// BullMQ は外部から渡した接続を close しないため、全 queue を閉じてから解放する
		if (this.sharedProducerConnection.status !== 'end') {
			await this.sharedProducerConnection.quit();
		}
	}

	async onApplicationShutdown(signal: string): Promise<void> {
		await this.dispose();
	}
}
