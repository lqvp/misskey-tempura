/*
 * SPDX-FileCopyrightText: chan-mai and lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import type { MiMeta, MiNote } from '@/models/_.js';
import { DI } from '@/di-symbols.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { LlmModerationQueueService } from '@tempura/backend/core/LlmModerationQueueService.js';
import { bindThis } from '@/decorators.js';

type ModerationInput = {
	text?: string | null;
	cw?: string | null;
	pollChoices?: string[] | null;
};

const DEFAULT_OPEN_LLM_MODERATION_API_URL = 'https://api.openai.com/v1/moderations';
const DEFAULT_OPEN_LLM_MODERATION_MODEL = 'omni-moderation-latest';

// モデレーション API の並列数上限。API のレイテンシが高いときに
// リクエストとメモリが際限なく積まれるのを防ぐ(fire-and-forget 呼び出しのため)
const MAX_CONCURRENT_MODERATION_REQUESTS = 16;
// 待機中のリクエスト数上限。超過分はスキップしてログに残す
const MAX_QUEUED_MODERATION_REQUESTS = 100;

@Injectable()
export class OpenLlmModerationService {
	private logger;

	private activeRequests = 0;
	private queuedRequests = 0;

	constructor(
		@Inject(DI.meta)
		private meta: MiMeta,

		private httpRequestService: HttpRequestService,
		private llmModerationQueueService: LlmModerationQueueService,
		private loggerService: LoggerService,
	) {
		this.logger = this.loggerService.getLogger('openllm-moderation');
	}

	@bindThis
	public async moderateNote(note: MiNote, input: ModerationInput): Promise<void> {
		// 対象外のノートで待機枠を消費しないよう、
		// 並行数上限のチェック前に安い対象判定を済ませておく
		if (!this.isEligible(note, input)) return;

		// 並行数・待機数の上限でバックプレッシャーをかける
		if (this.activeRequests >= MAX_CONCURRENT_MODERATION_REQUESTS) {
			if (this.queuedRequests >= MAX_QUEUED_MODERATION_REQUESTS) {
				this.logger.warn(`Skipping LLM moderation for note ${note.id}: too many pending moderation requests`);
				return;
			}
			this.queuedRequests++;
			try {
				while (this.activeRequests >= MAX_CONCURRENT_MODERATION_REQUESTS) {
					await new Promise(resolve => setTimeout(resolve, 250));
				}
			} finally {
				this.queuedRequests--;
			}
		}
		this.activeRequests++;
		try {
			await this.performModeration(note, input);
		} finally {
			this.activeRequests--;
		}
	}

	/** モデレーション対象かどうかの安い判定(設定変更を拾えるよう performModeration 内でも再確認する) */
	private isEligible(note: MiNote, input: ModerationInput): boolean {
		if (!this.meta.openLlmModerationEnabled) return false;
		if (!this.meta.openLlmModerationApiKey) return false;

		const isRemote = note.userHost != null;
		if (isRemote && !this.meta.openLlmModerationIncludeRemote) return false;

		const visibilities = this.meta.openLlmModerationVisibilities ?? [];
		if (!visibilities.includes(note.visibility)) return false;

		if (!this.buildInputText(input)) return false;
		return true;
	}

	private async performModeration(note: MiNote, input: ModerationInput): Promise<void> {
		if (!this.meta.openLlmModerationEnabled) return;
		if (!this.meta.openLlmModerationApiKey) return;

		const isRemote = note.userHost != null;
		if (isRemote && !this.meta.openLlmModerationIncludeRemote) return;

		const visibilities = this.meta.openLlmModerationVisibilities ?? [];
		if (!visibilities.includes(note.visibility)) return;

		const content = this.buildInputText(input);
		if (!content) return;

		const model = this.meta.openLlmModerationModel ?? DEFAULT_OPEN_LLM_MODERATION_MODEL;
		const apiUrl = this.meta.openLlmModerationApiUrl ?? DEFAULT_OPEN_LLM_MODERATION_API_URL;
		// カスタムURL設定時のみローカルアドレスを許可
		const isLocalAddressAllowed = this.meta.openLlmModerationApiUrl != null;

		try {
			const response = await this.httpRequestService.send(apiUrl, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'Authorization': `Bearer ${this.meta.openLlmModerationApiKey}`,
				},
				body: JSON.stringify({
					model,
					input: content,
				}),
				timeout: 30000,
				isLocalAddressAllowed,
			}, {
				throwErrorWhenResponseNotOk: true,
			});

			const data = await response.json() as {
				id?: string;
				model?: string;
				results?: Array<{
					flagged?: boolean;
					categories?: Record<string, boolean>;
					category_scores?: Record<string, number>;
				}>;
			};

			const result = data.results?.[0];
			if (!result?.flagged) return;

			const categories = result.categories ?? {};
			const flaggedCategories = Object.entries(categories)
				.filter(([, value]) => value)
				.map(([key]) => key);

			await this.llmModerationQueueService.enqueue({
				note,
				provider: 'openai',
				model: data.model ?? model,
				flaggedCategories,
				categoryScores: result.category_scores ?? {},
				rawResult: result ?? null,
			});
		} catch (err) {
			this.logger.error('LLM moderation failed', { err });
		}
	}

	private buildInputText(input: ModerationInput): string | null {
		const parts: string[] = [];
		if (input.cw) parts.push(`[CW] ${input.cw}`);
		if (input.text) parts.push(input.text);
		if (input.pollChoices && input.pollChoices.length > 0) {
			parts.push(`Poll: ${input.pollChoices.join(' / ')}`);
		}

		const joined = parts.join('\n\n').trim();
		if (joined.length === 0) return null;

		return joined.slice(0, 8000);
	}
}
