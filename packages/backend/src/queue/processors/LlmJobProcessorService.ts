/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import * as Bull from 'bullmq';
import { LlmJobService, LlmJobCancellationService } from '@/core/LlmJobService.js';
import { ServerLlmGenerationService, ServerLlmGenerationError } from '@/core/ServerLlmGenerationService.js';
import type { LlmUsagePurpose } from '@/core/LlmUsageService.js';
import type { LlmJobData } from '../types.js';
import { bindThis } from '@/decorators.js';

@Injectable()
export class LlmJobProcessorService {
	constructor(
		private llmJobService: LlmJobService,
		private llmJobCancellationService: LlmJobCancellationService,
		private serverLlmGenerationService: ServerLlmGenerationService,
	) {}

	@bindThis
	public async processCleanup(): Promise<void> {
		await this.llmJobService.expireTimedOutActiveJobs();
		await this.llmJobService.deleteExpiredTerminalJobs();
	}

	@bindThis
	public async process(job: Bull.Job<LlmJobData>): Promise<void> {
		const entity = await this.llmJobService.getJobFromMaster(job.data.jobId);
		if (entity == null) return;

		const unexpired = await this.llmJobService.expireIfNeeded(entity);
		if (!['queued', 'running'].includes(unexpired.status)) return;
		if (unexpired.cancelRequested) {
			await this.llmJobService.markTerminal(unexpired, 'canceled', {
				errorCode: 'CANCELED',
				errorMessage: 'Canceled by user.',
				upstreamOutcome: 'notSent',
			});
			return;
		}
		if (unexpired.inputText == null || unexpired.prompt == null) {
			await this.llmJobService.markTerminal(unexpired, 'failed', {
				errorCode: 'JOB_PAYLOAD_MISSING',
				errorMessage: 'Job payload is missing.',
				upstreamOutcome: 'notSent',
			});
			return;
		}
		if (await this.llmJobService.isUserDeletedFromMaster(unexpired.userId)) {
			await this.llmJobService.markTerminal(unexpired, 'failed', {
				errorCode: 'ACCOUNT_DELETED',
				errorMessage: 'Account is being deleted.',
				upstreamOutcome: 'notSent',
			});
			return;
		}

		const inputText = unexpired.inputText;
		const prompt = unexpired.prompt;
		const running = await this.llmJobService.markRunning(unexpired);
		if (running.status !== 'running') return;
		if (await this.llmJobService.isUserDeletedFromMaster(running.userId)) {
			await this.llmJobService.markTerminal(running, 'failed', {
				errorCode: 'ACCOUNT_DELETED',
				errorMessage: 'Account is being deleted.',
				upstreamOutcome: 'notSent',
			});
			return;
		}
		const beforeSend = await this.llmJobService.getJobFromMaster(running.id);
		if (beforeSend == null || beforeSend.status !== 'running') return;
		const controller = this.llmJobCancellationService.register(running.id);
		if (beforeSend.cancelRequested) controller.abort(new DOMException('Canceled', 'AbortError'));

		let cancelCheckInFlight = false;
		const cancelPolling = setInterval(() => {
			if (cancelCheckInFlight || controller.signal.aborted) return;
			cancelCheckInFlight = true;
			void this.llmJobService.getJobFromMaster(running.id).then(latest => {
				if (latest == null || latest.status !== 'running' || latest.cancelRequested) {
					controller.abort(new DOMException('Canceled', 'AbortError'));
				}
			}).catch(() => {}).finally(() => {
				cancelCheckInFlight = false;
			});
		}, 1000);

		try {
			const generated = await this.serverLlmGenerationService.generate({
				userId: running.userId,
				purpose: running.purpose as LlmUsagePurpose,
				text: inputText,
				prompt: prompt,
				fileUris: running.fileUris,
				expectedDestinationId: running.expectedDestinationId,
				signal: controller.signal,
			});
			const latest = await this.llmJobService.getJobFromMaster(running.id) ?? running;
			if (latest.cancelRequested || controller.signal.aborted) {
				await this.llmJobService.markTerminal(latest, 'canceled', {
					errorCode: 'CANCELED',
					errorMessage: 'Canceled by user.',
					upstreamOutcome: 'succeeded',
				});
			} else {
				await this.llmJobService.markTerminal(latest, 'succeeded', {
					result: generated.response,
					model: generated.model,
					upstreamOutcome: 'succeeded',
				});
			}
		} catch (error) {
			const latest = await this.llmJobService.getJobFromMaster(running.id) ?? running;
			const generationError = error instanceof ServerLlmGenerationError ? error : null;
			const canceled = latest.cancelRequested || controller.signal.aborted || generationError?.code === 'ABORTED';
			await this.llmJobService.markTerminal(latest, canceled ? 'canceled' : 'failed', {
				errorCode: canceled ? 'CANCELED' : generationError?.code ?? 'LLM_API_ERROR',
				errorMessage: canceled ? 'Canceled by user.' : generationError?.message ?? (error instanceof Error ? error.message : 'Unknown error occurred'),
				upstreamOutcome: generationError?.upstreamOutcome ?? 'sentOrUnknown',
			});
		} finally {
			clearInterval(cancelPolling);
			this.llmJobCancellationService.unregister(running.id);
		}
	}
}
