/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import * as Bull from 'bullmq';
import { DataSource, In, LessThan } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { LlmJobsRepository, MiMeta } from '@/models/_.js';
import { MiLlmJob, type LlmJobStatus } from '@/models/LlmJob.js';
import { MiUser } from '@/models/User.js';
import type { LlmJobData } from '@/queue/types.js';
import { IdService } from '@/core/IdService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { NotificationService } from '@/core/NotificationService.js';
import { computeServerOpenAIDestinationId } from '@/core/entities/MetaEntityService.js';
import type { LlmUsagePurpose } from '@/core/LlmUsageService.js';
import type { Packed } from '@/misc/json-schema.js';
import { bindThis } from '@/decorators.js';

export const LLM_JOB_RETENTION_MS = 24 * 60 * 60 * 1000;
export const LLM_JOB_ACTIVE_TIMEOUT_MS = 10 * 60 * 1000;

export class LlmJobServiceError extends Error {
	constructor(
		message: string,
		public readonly code: 'EMPTY_TEXT' | 'EMPTY_PROMPT' | 'LLM_NOT_ENABLED' | 'LLM_DESTINATION_MISMATCH' | 'ACCOUNT_DELETED' | 'NO_SUCH_JOB' | 'JOB_NOT_CANCELABLE',
	) {
		super(message);
		this.name = 'LlmJobServiceError';
	}
}

@Injectable()
export class LlmJobCancellationService {
	private controllers = new Map<string, AbortController>();

	public register(jobId: string): AbortController {
		const existing = this.controllers.get(jobId);
		if (existing) return existing;
		const controller = new AbortController();
		this.controllers.set(jobId, controller);
		return controller;
	}

	public cancel(jobId: string): void {
		this.controllers.get(jobId)?.abort(new DOMException('Canceled', 'AbortError'));
	}

	public unregister(jobId: string): void {
		this.controllers.delete(jobId);
	}
}

@Injectable()
export class LlmJobService {
	constructor(
		@Inject(DI.meta)
		private serverSettings: MiMeta,

		@Inject(DI.db)
		private db: DataSource,

		@Inject(DI.llmJobsRepository)
		private llmJobsRepository: LlmJobsRepository,

		@Inject('queue:llm')
		private llmQueue: Bull.Queue<LlmJobData>,

		private idService: IdService,
		private globalEventService: GlobalEventService,
		private notificationService: NotificationService,
		private llmJobCancellationService: LlmJobCancellationService,
	) {}

	private async runOnMaster<T>(operation: (manager: DataSource['manager']) => Promise<T>): Promise<T> {
		const queryRunner = this.db.createQueryRunner('master');
		try {
			return await operation(queryRunner.manager);
		} finally {
			await queryRunner.release();
		}
	}

	@bindThis
	public async getJobFromMaster(jobId: string): Promise<MiLlmJob | null> {
		return await this.runOnMaster(manager => manager.findOneBy(MiLlmJob, { id: jobId }));
	}

	@bindThis
	public async isUserDeletedFromMaster(userId: MiUser['id']): Promise<boolean> {
		const user = await this.runOnMaster(manager => manager.findOneBy(MiUser, { id: userId }));
		return user == null || user.isDeleted;
	}

	@bindThis
	public pack(job: MiLlmJob, options: { includeResult?: boolean } = {}): Packed<'LlmJob'> {
		return {
			id: job.id,
			userId: job.userId,
			purpose: job.purpose,
			status: job.status,
			...(options.includeResult !== false && job.result != null ? { result: job.result } : {}),
			errorCode: job.errorCode,
			errorMessage: job.errorMessage,
			upstreamOutcome: job.upstreamOutcome,
			model: job.model,
			createdAt: job.createdAt.toISOString(),
			updatedAt: job.updatedAt.toISOString(),
			startedAt: job.startedAt?.toISOString() ?? null,
			finishedAt: job.finishedAt?.toISOString() ?? null,
			expiresAt: job.expiresAt.toISOString(),
		} as Packed<'LlmJob'>;
	}

	@bindThis
	public async create(user: MiUser, args: {
		text: string;
		prompt: string;
		purpose: LlmUsagePurpose;
		expectedDestinationId?: string | null;
		fileUris?: string[] | null;
	}): Promise<MiLlmJob> {
		if (args.text === '') throw new LlmJobServiceError('Text is empty.', 'EMPTY_TEXT');
		if (args.prompt === '') throw new LlmJobServiceError('Prompt is empty.', 'EMPTY_PROMPT');
		if (await this.isUserDeletedFromMaster(user.id)) {
			throw new LlmJobServiceError('Account is being deleted.', 'ACCOUNT_DELETED');
		}
		if (!this.serverSettings.serverOpenAIEnabled) {
			throw new LlmJobServiceError('Server LLM feature is not enabled', 'LLM_NOT_ENABLED');
		}
		if (args.expectedDestinationId != null) {
			const currentDestinationId = computeServerOpenAIDestinationId({
				serverOpenAIEnabled: this.serverSettings.serverOpenAIEnabled,
				serverOpenAIBaseURL: this.serverSettings.serverOpenAIBaseURL,
				serverOpenAIDestinationKey: this.serverSettings.serverOpenAIDestinationKey,
			});
			if (currentDestinationId == null || currentDestinationId !== args.expectedDestinationId) {
				throw new LlmJobServiceError('Server LLM destination has changed.', 'LLM_DESTINATION_MISMATCH');
			}
		}

		const now = new Date();
		const job = await this.llmJobsRepository.insertOne({
			id: this.idService.gen(),
			userId: user.id,
			purpose: args.purpose,
			status: 'queued',
			inputText: args.text,
			prompt: args.prompt,
			fileUris: args.fileUris?.slice(0, 4) ?? null,
			result: null,
			errorCode: null,
			errorMessage: null,
			upstreamOutcome: null,
			model: null,
			expectedDestinationId: args.expectedDestinationId ?? null,
			cancelRequested: false,
			createdAt: now,
			updatedAt: now,
			startedAt: null,
			finishedAt: null,
			expiresAt: new Date(now.getTime() + LLM_JOB_RETENTION_MS),
		});

		try {
			await this.llmQueue.add('generate', { jobId: job.id }, {
				jobId: job.id,
				attempts: 1,
				removeOnComplete: true,
				removeOnFail: true,
			});
		} catch (err) {
			await this.llmJobsRepository.delete(job.id);
			throw err;
		}

		const latest = await this.getJobFromMaster(job.id) ?? job;
		this.publishJobUpdated(latest);
		return latest;
	}

	@bindThis
	public async getOwnedJob(userId: MiUser['id'], jobId: string): Promise<MiLlmJob | null> {
		return await this.runOnMaster(manager => manager.findOneBy(MiLlmJob, { id: jobId, userId }));
	}

	@bindThis
	public async listOwnedJobs(userId: MiUser['id'], limit: number): Promise<MiLlmJob[]> {
		return await this.llmJobsRepository.find({
			where: { userId },
			order: { createdAt: 'DESC' },
			take: limit,
		});
	}

	@bindThis
	public async cancel(userId: MiUser['id'], jobId: string): Promise<MiLlmJob> {
		const job = await this.getOwnedJob(userId, jobId);
		if (job == null) throw new LlmJobServiceError('No such job.', 'NO_SUCH_JOB');
		if (!['queued', 'running'].includes(job.status)) return job;

		const now = new Date();
		const cancelUpdate = await this.llmJobsRepository.createQueryBuilder()
			.update(MiLlmJob)
			.set({ cancelRequested: true, updatedAt: now })
			.where('id = :id AND status IN (:...activeStatuses)', { id: job.id, activeStatuses: ['queued', 'running'] })
			.execute();
		if (cancelUpdate.affected !== 1) {
			return await this.getJobFromMaster(job.id) ?? job;
		}

		const latest = await this.getJobFromMaster(job.id) ?? job;
		if (latest.status === 'queued') {
			await this.llmQueue.remove(job.id).catch(() => {});
			const canceled = await this.markTerminal(latest, 'canceled', {
				errorCode: 'CANCELED',
				errorMessage: 'Canceled by user.',
				upstreamOutcome: 'notSent',
			});
			if (canceled.status !== 'running') return canceled;
		}

		this.llmJobCancellationService.cancel(job.id);
		const running = await this.getJobFromMaster(job.id) ?? latest;
		this.publishJobUpdated(running);
		return running;
	}

	@bindThis
	public async markRunning(job: MiLlmJob): Promise<MiLlmJob> {
		const now = new Date();
		const result = await this.llmJobsRepository.createQueryBuilder()
			.update(MiLlmJob)
			.set({ status: 'running', startedAt: now, updatedAt: now })
			.where('id = :id AND status = :status AND "cancelRequested" = false', { id: job.id, status: 'queued' })
			.execute();
		const latest = await this.getJobFromMaster(job.id) ?? job;
		if (result.affected === 1) {
			this.publishJobUpdated(latest);
		}
		return latest;
	}

	@bindThis
	public async markTerminal(job: MiLlmJob, status: Exclude<LlmJobStatus, 'queued' | 'running'>, args: {
		result?: Record<string, any> | null;
		model?: string | null;
		errorCode?: string | null;
		errorMessage?: string | null;
		upstreamOutcome?: 'notSent' | 'sentOrUnknown' | 'succeeded' | null;
	}): Promise<MiLlmJob> {
		const latest = await this.getJobFromMaster(job.id) ?? job;
		if (!['queued', 'running'].includes(latest.status)) return latest;

		const now = new Date();
		const result = await this.llmJobsRepository.createQueryBuilder()
			.update(MiLlmJob)
			.set({
				status,
				result: args.result ?? null,
				model: args.model ?? latest.model,
				errorCode: args.errorCode ?? null,
				errorMessage: args.errorMessage ?? null,
				upstreamOutcome: args.upstreamOutcome ?? null,
				inputText: null,
				prompt: null,
				fileUris: null,
				cancelRequested: false,
				finishedAt: now,
				updatedAt: now,
			})
			.where(`id = :id AND status IN (:...activeStatuses)${status !== 'canceled' ? ' AND "cancelRequested" = false' : ''}`, { id: latest.id, activeStatuses: ['queued', 'running'] })
			.execute();
		if (result.affected !== 1) {
			const current = await this.getJobFromMaster(job.id) ?? latest;
			if (status !== 'canceled' && ['queued', 'running'].includes(current.status) && current.cancelRequested) {
				return await this.markTerminal(current, 'canceled', {
					errorCode: 'CANCELED',
					errorMessage: 'Canceled by user.',
					upstreamOutcome: args.upstreamOutcome ?? null,
				});
			}
			return current;
		}
		const terminal = await this.getJobFromMaster(latest.id) ?? latest;
		this.llmJobCancellationService.unregister(terminal.id);
		this.publishJobUpdated(terminal);
		this.notificationService.createNotification(terminal.userId, 'llmJobCompleted', {
			jobId: terminal.id,
			purpose: terminal.purpose,
			status,
		});
		return terminal;
	}

	@bindThis
	public async expireIfNeeded(job: MiLlmJob): Promise<MiLlmJob> {
		if (!['queued', 'running'].includes(job.status) || job.createdAt.getTime() + LLM_JOB_ACTIVE_TIMEOUT_MS > Date.now()) return job;
		if (job.startedAt != null) this.llmJobCancellationService.cancel(job.id);
		return await this.markTerminal(job, 'expired', {
			errorCode: 'EXPIRED',
			errorMessage: 'Job expired before completion.',
			upstreamOutcome: job.startedAt == null ? 'notSent' : 'sentOrUnknown',
		});
	}

	@bindThis
	public async expireTimedOutActiveJobs(): Promise<void> {
		const jobs = await this.llmJobsRepository.find({
			where: {
				status: In(['queued', 'running']),
				createdAt: LessThan(new Date(Date.now() - LLM_JOB_ACTIVE_TIMEOUT_MS)),
			},
			take: 100,
		});
		for (const job of jobs) {
			await this.expireIfNeeded(job);
		}
	}

	@bindThis
	public async deleteExpiredTerminalJobs(): Promise<void> {
		await this.llmJobsRepository.delete({
			status: In(['succeeded', 'failed', 'canceled', 'expired']),
			expiresAt: LessThan(new Date()),
		});
	}

	@bindThis
	public async deleteUserJobs(userId: MiUser['id']): Promise<void> {
		const activeJobs = await this.runOnMaster(manager => manager.find(MiLlmJob, {
			where: {
				userId,
				status: In(['queued', 'running']),
			},
			select: { id: true },
		}));
		if (activeJobs.length > 0) {
			await this.llmJobsRepository.createQueryBuilder()
				.update(MiLlmJob)
				.set({ cancelRequested: true, updatedAt: new Date() })
				.where('id IN (:...ids)', { ids: activeJobs.map(job => job.id) })
				.execute();
			for (const job of activeJobs) this.llmJobCancellationService.cancel(job.id);
		}
		await this.llmJobsRepository.delete({ userId });
	}

	private publishJobUpdated(job: MiLlmJob): void {
		this.globalEventService.publishMainStream(job.userId, 'llmJobUpdated', {
			jobId: job.id,
			purpose: job.purpose,
			status: job.status,
			cancelRequested: job.cancelRequested,
		});
	}
}
