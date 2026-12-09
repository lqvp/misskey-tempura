/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { get, set } from 'idb-keyval';
import { api } from '@/scripts/operations.js';

const HISTORY_KEY_PREFIX = 'tempura-llm-task-history';
const DELETED_SERVER_JOBS_KEY_PREFIX = 'tempura-llm-task-history-deleted-server-jobs';
const SERVER_JOB_TOMBSTONE_RETENTION_MS = 25 * 60 * 60 * 1000;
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

type ServerJobTombstones = Record<string, number>;

function historyKey(userId: string): string {
	return `${HISTORY_KEY_PREFIX}:${userId}`;
}

function deletedServerJobsKey(userId: string): string {
	return `${DELETED_SERVER_JOBS_KEY_PREFIX}:${userId}`;
}

async function readServerJobTombstones(userId: string): Promise<ServerJobTombstones> {
	try {
		const saved = await get(deletedServerJobsKey(userId)) as ServerJobTombstones | undefined;
		if (saved == null || typeof saved !== 'object') return {};
		const cutoff = Date.now() - SERVER_JOB_TOMBSTONE_RETENTION_MS;
		return Object.fromEntries(Object.entries(saved).filter(([, deletedAt]) => deletedAt > cutoff));
	} catch {
		return {};
	}
}

export async function archiveServerLlmJob(userId: string, jobId: string): Promise<void> {
	if ((await readServerJobTombstones(userId))[jobId] != null) return;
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
		if ((await readServerJobTombstones(userId))[jobId] != null) return;
		let history: LlmTaskHistoryEntry[] = [];
		try {
			const saved = await get(historyKey(userId)) as LlmTaskHistoryEntry[] | undefined;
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
		await set(historyKey(userId), history.slice(0, HISTORY_LIMIT));
	}));
	historyWriteChain = write.catch(() => {});
	await write;
}
