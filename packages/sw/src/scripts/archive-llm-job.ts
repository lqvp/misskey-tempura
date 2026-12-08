/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { get, set } from 'idb-keyval';
import { api } from '@/scripts/operations.js';

const HISTORY_KEY = 'tempura-llm-task-history';
const HISTORY_LIMIT = 100;
let historyWriteChain: Promise<void> = Promise.resolve();

async function withHistoryLock<T>(operation: () => Promise<T>): Promise<T> {
	if ('locks' in navigator && navigator.locks != null) {
		return await navigator.locks.request('tempura-llm-task-history-write', operation);
	}
	return await operation();
}

type ServerLlmJob = {
	id: string;
	purpose: string;
	status: 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled' | 'expired';
	result?: unknown;
	errorCode?: string | null;
	errorMessage?: string | null;
	model?: string | null;
	upstreamOutcome?: string | null;
	createdAt: string;
	updatedAt: string;
};

type LlmTaskHistoryEntry = {
	id: string;
	serverJobId?: string;
	mode: 'server' | 'direct';
	purpose: string;
	status: ServerLlmJob['status'] | 'interrupted';
	createdAt: number;
	updatedAt: number;
	result?: unknown;
	errorCode?: string;
	errorMessage?: string;
	model?: string;
	upstreamOutcome?: string;
};

export async function archiveServerLlmJob(userId: string, jobId: string): Promise<void> {
	const response = await api('notes/llm-jobs/show', userId, { jobId }) as { job: ServerLlmJob } | undefined;
	if (response?.job == null) return;

	const job = response.job;
	const entry: LlmTaskHistoryEntry = {
		id: `server:${job.id}`,
		serverJobId: job.id,
		mode: 'server',
		purpose: job.purpose,
		status: job.status,
		createdAt: new Date(job.createdAt).getTime(),
		updatedAt: new Date(job.updatedAt).getTime(),
		result: job.result,
		errorCode: job.errorCode ?? undefined,
		errorMessage: job.errorMessage ?? undefined,
		model: job.model ?? undefined,
		upstreamOutcome: job.upstreamOutcome ?? undefined,
	};

	const write = historyWriteChain.then(() => withHistoryLock(async () => {
		let history: LlmTaskHistoryEntry[] = [];
		try {
			const saved = await get(HISTORY_KEY) as LlmTaskHistoryEntry[] | undefined;
			history = Array.isArray(saved) ? saved : [];
		} catch {
			history = [];
		}

		const index = history.findIndex(x => x.id === entry.id || x.serverJobId === job.id);
		if (index >= 0) {
			history[index] = { ...history[index], ...entry, updatedAt: Date.now() };
		} else {
			history.unshift(entry);
		}
		await set(HISTORY_KEY, history.slice(0, HISTORY_LIMIT));
	}));
	historyWriteChain = write.catch(() => {});
	await write;
}
