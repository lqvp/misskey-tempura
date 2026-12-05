/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { UsersRepository } from '@/models/_.js';
import type { MiUser } from '@/models/User.js';
import type Logger from '@/logger.js';
import { NoteMakePrivateService, type MakePrivateManyExecutionResult } from '@tempura/backend/core/NoteMakePrivateService.js';
import { NotificationService } from '@/core/NotificationService.js';
import { MetaService } from '@/core/MetaService.js';
import { bindThis } from '@/decorators.js';
import { QueueLoggerService } from '@/queue/QueueLoggerService.js';
import type * as Bull from 'bullmq';
import type { DbUserMakePrivateManyJobData } from '@/queue/types.js';

@Injectable()
export class MakePrivateManyProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		private noteMakePrivateService: NoteMakePrivateService,
		private notificationService: NotificationService,
		private metaService: MetaService,
		private queueLoggerService: QueueLoggerService,
	) {
		this.logger = this.queueLoggerService.logger.createSubLogger('make-private-many');
	}

	private isFinalAttempt(job: Bull.Job<DbUserMakePrivateManyJobData>): boolean {
		return job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
	}

	private async releaseCooldown(job: Bull.Job<DbUserMakePrivateManyJobData>, userId: string): Promise<void> {
		if (job.data.cooldownToken != null) {
			await this.noteMakePrivateService.releaseCooldown(userId, job.data.cooldownToken);
		}
	}

	private async notify(user: MiUser, result: MakePrivateManyExecutionResult | null, failed: boolean): Promise<void> {
		const body = result == null
			? 'ノートの一括非公開化処理がエラーで中断されました。時間をおいて再度お試しください。'
			: failed
				? [
					'ノートの一括非公開化で一部の処理に失敗しました。',
					'',
					`対象: ${result.total}件`,
					`非公開化: ${result.succeeded}件`,
					`スキップ: ${result.skipped}件`,
					`失敗: ${result.failed.length}件`,
				].join('\n')
				: [
					'ノートの一括非公開化が完了しました。',
					'',
					`対象: ${result.total}件`,
					`非公開化: ${result.succeeded}件`,
					`スキップ: ${result.skipped}件`,
				].join('\n');

		try {
			await this.notificationService.createNotification(user.id, 'app', {
				appAccessTokenId: null,
				customBody: body,
				customHeader: failed ? '[システム通知] ノートの一括非公開化で一部失敗' : '[システム通知] ノートの一括非公開化完了',
				customIcon: (await this.metaService.fetch()).iconUrl,
			});
		} catch (err) {
			this.logger.warn(`Failed to send make-private-many notification for user ${user.id}: ${err}`);
		}
	}

	@bindThis
	public async process(job: Bull.Job<DbUserMakePrivateManyJobData>): Promise<string | void> {
		let user: MiUser | null;
		try {
			user = await this.usersRepository.findOneBy({ id: job.data.user.id });
		} catch (err) {
			if (this.isFinalAttempt(job)) {
				await this.releaseCooldown(job, job.data.user.id);
			}
			throw err;
		}
		if (user == null) {
			await this.releaseCooldown(job, job.data.user.id);
			return;
		}

		this.logger.info(`Making notes private for user ${user.id} (since=${job.data.sinceDate}, until=${job.data.untilDate})...`);

		let targetNoteIds = job.data.targetNoteIds;
		if (targetNoteIds == null) {
			try {
				targetNoteIds = (await this.noteMakePrivateService.createExecutionPlan(user, job.data.sinceDate, job.data.untilDate)).targetNoteIds;
			} catch (err) {
				if (this.isFinalAttempt(job)) {
					await this.notify(user, null, true);
					await this.releaseCooldown(job, user.id);
				}
				throw err;
			}
		}

		let result: MakePrivateManyExecutionResult;
		try {
			result = await this.noteMakePrivateService.executeMany(user, targetNoteIds);
		} catch (err) {
			if (this.isFinalAttempt(job)) {
				await this.notify(user, null, true);
				await this.releaseCooldown(job, user.id);
			}
			throw err;
		}

		if (result.failed.length > 0) {
			this.logger.warn(`Failed to make ${result.failed.length}/${result.total} notes private for user ${user.id}: ${result.failed.join(',')}`);
			if (this.isFinalAttempt(job)) {
				await this.notify(user, result, true);
				await this.releaseCooldown(job, user.id);
			}
			throw new Error(`failed to make ${result.failed.length}/${result.total} notes private`);
		}

		await this.notify(user, result, false);
		this.logger.succ(`Made ${result.succeeded} notes private for user ${user.id}.`);
		return `Made ${result.succeeded} notes private`;
	}
}
