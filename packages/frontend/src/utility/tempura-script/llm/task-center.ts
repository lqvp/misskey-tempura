/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { get, set } from 'idb-keyval';
import { computed, shallowRef } from 'vue';
import { misskeyApi } from '@/utility/misskey-api.js';
import { useStream } from '@/stream.js';
import { $i } from '@/i.js';
import { genId } from '@/utility/id.js';
import type { GenerateLLMOptions, LLMResponse } from './types.js';

export type LlmTaskStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled' | 'expired' | 'interrupted';

export interface LlmTaskHistoryEntry {
	id: string;
	serverJobId?: string;
	mode: 'server' | 'direct';
	purpose: string;
	status: LlmTaskStatus;
	createdAt: number;
	updatedAt: number;
	result?: LLMResponse;
	errorCode?: string;
	errorMessage?: string;
	model?: string;
	upstreamOutcome?: string;
	ownerId?: string;
	ownerHeartbeatAt?: number;
}

interface ServerLlmJob {
	id: string;
	purpose: string;
	status: LlmTaskStatus;
	result?: LLMResponse | null;
	errorCode?: string | null;
	errorMessage?: string | null;
	model?: string | null;
	upstreamOutcome?: string | null;
	createdAt: string;
	updatedAt: string;
}

const HISTORY_KEY_PREFIX = 'tempura-llm-task-history';
const DELETED_SERVER_JOBS_KEY_PREFIX = 'tempura-llm-task-history-deleted-server-jobs';
const SERVER_JOB_TOMBSTONE_RETENTION_MS = 25 * 60 * 60 * 1000;
const HISTORY_LIMIT = 100;
const POLL_INTERVAL_MS = 10000;
const SHOW_REQUEST_MIN_INTERVAL_MS = 1100;
const POLL_TIMEOUT_MS = 5 * 60 * 1000;
const DIRECT_OWNER_HEARTBEAT_MS = 5000;
const DIRECT_OWNER_STALE_MS = 15000;
const directOwnerId = genId();

export const llmActiveTasks = shallowRef<LlmTaskHistoryEntry[]>([]);
export const llmHistory = shallowRef<LlmTaskHistoryEntry[]>([]);
export const llmHistoryLoaded = shallowRef(false);

let historyWriteChain: Promise<void> = Promise.resolve();

async function withHistoryLock<T>(operation: () => Promise<T>): Promise<T> {
	if ('locks' in navigator && navigator.locks != null) {
		return await navigator.locks.request('tempura-llm-task-history-write', operation);
	}
	return await operation();
}

function enqueueHistoryWrite<T>(operation: () => Promise<T>): Promise<T> {
	const run = historyWriteChain.then(() => withHistoryLock(operation), () => withHistoryLock(operation));
	historyWriteChain = run.then(() => undefined, () => undefined);
	return run;
}

export const llmHasActiveTasks = computed(() => llmActiveTasks.value.length > 0);

function now(): number {
	return Date.now();
}

function toHistoryEntry(job: ServerLlmJob): LlmTaskHistoryEntry {
	return {
		id: `server:${job.id}`,
		serverJobId: job.id,
		mode: 'server',
		purpose: job.purpose,
		status: job.status,
		createdAt: new Date(job.createdAt).getTime(),
		updatedAt: new Date(job.updatedAt).getTime(),
		result: job.result ?? undefined,
		errorCode: job.errorCode ?? undefined,
		errorMessage: job.errorMessage ?? undefined,
		model: job.model ?? undefined,
		upstreamOutcome: job.upstreamOutcome ?? undefined,
	};
}

function isTerminal(status: LlmTaskStatus): boolean {
	return ['succeeded', 'failed', 'canceled', 'expired', 'interrupted'].includes(status);
}

function upsertActive(entry: LlmTaskHistoryEntry): void {
	if (isTerminal(entry.status)) {
		llmActiveTasks.value = llmActiveTasks.value.filter(x => x.id !== entry.id);
		return;
	}
	const terminalHistoryEntry = llmHistory.value.find(x => x.id === entry.id || (entry.serverJobId != null && x.serverJobId === entry.serverJobId));
	if (terminalHistoryEntry != null && isTerminal(terminalHistoryEntry.status)) return;
	const index = llmActiveTasks.value.findIndex(x => x.id === entry.id);
	if (index >= 0) {
		const next = llmActiveTasks.value.slice();
		next[index] = entry;
		llmActiveTasks.value = next;
	} else {
		llmActiveTasks.value = [...llmActiveTasks.value, entry];
	}
}

function historyKey(): string {
	return `${HISTORY_KEY_PREFIX}:${$i?.id ?? 'anonymous'}`;
}

function deletedServerJobsKey(): string {
	return `${DELETED_SERVER_JOBS_KEY_PREFIX}:${$i?.id ?? 'anonymous'}`;
}

type ServerJobTombstones = Record<string, number>;

function pruneServerJobTombstones(tombstones: ServerJobTombstones): ServerJobTombstones {
	const cutoff = now() - SERVER_JOB_TOMBSTONE_RETENTION_MS;
	return Object.fromEntries(Object.entries(tombstones).filter(([, deletedAt]) => deletedAt > cutoff));
}

async function readServerJobTombstones(): Promise<ServerJobTombstones> {
	try {
		const saved = await get(deletedServerJobsKey()) as ServerJobTombstones | undefined;
		if (saved == null || typeof saved !== 'object') return {};
		return pruneServerJobTombstones(saved);
	} catch {
		return {};
	}
}

async function addServerJobTombstones(jobIds: string[]): Promise<void> {
	if (jobIds.length === 0) return;
	const tombstones = await readServerJobTombstones();
	for (const jobId of jobIds) tombstones[jobId] = now();
	try {
		await set(deletedServerJobsKey(), pruneServerJobTombstones(tombstones));
	} catch {
		// IndexedDB may be unavailable in restricted browsing contexts.
	}
}

async function readPersistedHistory(): Promise<LlmTaskHistoryEntry[] | null> {
	try {
		const saved = await get(historyKey()) as LlmTaskHistoryEntry[] | undefined;
		return Array.isArray(saved) ? saved : [];
	} catch {
		return null;
	}
}

async function persistHistory(entries: LlmTaskHistoryEntry[]): Promise<void> {
	llmHistory.value = entries.slice(0, HISTORY_LIMIT);
	try {
		await set(historyKey(), llmHistory.value);
	} catch {
		// IndexedDB may be unavailable in restricted browsing contexts. Keep the in-memory history.
	}
}

export async function loadLlmTaskHistory(): Promise<void> {
	try {
		const saved = await readPersistedHistory();
		let interrupted = false;
		llmHistory.value = (saved ?? []).map(entry => {
			// direct mode is owned by the tab that started it. A still-running direct entry
			// after a fresh page load means that owner disappeared, so it must not be retried automatically.
			if (entry.mode === 'direct' && !isTerminal(entry.status)) {
				const heartbeatAt = entry.ownerHeartbeatAt ?? 0;
				if (now() - heartbeatAt < DIRECT_OWNER_STALE_MS) return entry;
				interrupted = true;
				return { ...entry, status: 'interrupted' as const, updatedAt: now() };
			}
			return entry;
		});
		if (interrupted) await persistHistory(llmHistory.value);
	} catch {
		llmHistory.value = [];
	} finally {
		llmHistoryLoaded.value = true;
	}
}

export async function archiveLlmTask(entry: LlmTaskHistoryEntry): Promise<void> {
	await enqueueHistoryWrite(async () => {
		if (!llmHistoryLoaded.value) await loadLlmTaskHistory();
		if (entry.serverJobId != null) {
			const tombstones = await readServerJobTombstones();
			if (tombstones[entry.serverJobId] != null) return;
		}
		const entries = (await readPersistedHistory()) ?? llmHistory.value;
		const existingIndex = entries.findIndex(x => x.id === entry.id || (entry.serverJobId != null && x.serverJobId === entry.serverJobId));
		const next = entries.slice();
		if (existingIndex >= 0) {
			const existing = next[existingIndex];
			if (isTerminal(existing.status) && !isTerminal(entry.status)) return;
			if (isTerminal(existing.status) && isTerminal(entry.status) && existing.updatedAt === entry.updatedAt) {
				llmHistory.value = entries.slice(0, HISTORY_LIMIT);
				return;
			}
			next[existingIndex] = { ...existing, ...entry };
		} else {
			next.unshift(entry);
		}
		await persistHistory(next);
	});
}

export async function markStaleDirectLlmTasksInterrupted(): Promise<void> {
	await enqueueHistoryWrite(async () => {
		const entries = (await readPersistedHistory()) ?? llmHistory.value;
		let changed = false;
		const next = entries.map(entry => {
			if (entry.mode !== 'direct' || isTerminal(entry.status)) return entry;
			const heartbeatAt = entry.ownerHeartbeatAt ?? 0;
			if (now() - heartbeatAt < DIRECT_OWNER_STALE_MS) return entry;
			changed = true;
			return { ...entry, status: 'interrupted' as const, updatedAt: now() };
		});
		if (changed) await persistHistory(next);
	});
}

export async function deleteLlmTaskHistoryEntry(id: string): Promise<void> {
	await enqueueHistoryWrite(async () => {
		const entries = (await readPersistedHistory()) ?? llmHistory.value;
		const target = entries.find(x => x.id === id);
		if (target?.serverJobId != null && isTerminal(target.status)) {
			await addServerJobTombstones([target.serverJobId]);
		}
		await persistHistory(entries.filter(x => x.id !== id));
	});
}

export async function clearLlmTaskHistory(): Promise<void> {
	await enqueueHistoryWrite(async () => {
		const entries = (await readPersistedHistory()) ?? llmHistory.value;
		await addServerJobTombstones(entries.flatMap(x => x.serverJobId != null && isTerminal(x.status) ? [x.serverJobId] : []));
		await persistHistory([]);
	});
}

let streamHooked = false;
const watchedJobs = new Map<string, (job: ServerLlmJob) => void>();

function updateFromServerJob(job: ServerLlmJob, archiveTerminal = true): void {
	const entry = toHistoryEntry(job);
	upsertActive(entry);
	if (archiveTerminal && isTerminal(entry.status)) {
		void archiveLlmTask(entry);
	}
	for (const watcher of watchedJobs.values()) watcher(job);
}

function hookLlmJobStream(): void {
	if (streamHooked) return;
	streamHooked = true;
	try {
		const connection = useStream().useChannel('main');
		connection.on('llmJobUpdated', (payload) => {
			if (payload.status === 'queued' || payload.status === 'running') {
				const existing = llmActiveTasks.value.find(x => x.serverJobId === payload.jobId) ?? llmHistory.value.find(x => x.serverJobId === payload.jobId);
				upsertActive({
					...existing,
					id: `server:${payload.jobId}`,
					serverJobId: payload.jobId,
					mode: 'server',
					purpose: payload.purpose,
					status: payload.status,
					createdAt: existing?.createdAt ?? now(),
					updatedAt: now(),
				});
				return;
			}
			void refreshServerLlmJob(payload.jobId);
		});
	} catch {
		// streaming is best-effort; polling below is the authoritative completion path
	}
}

export async function syncServerLlmJobs(): Promise<void> {
	try {
		const response = await misskeyApi('notes/llm-jobs/list', { limit: 30 }) as { jobs: ServerLlmJob[] };
		const tombstones = await readServerJobTombstones();
		for (const job of response.jobs) {
			if (tombstones[job.id] != null) continue;
			const entry = toHistoryEntry(job);
			updateFromServerJob(job, false);
			if (isTerminal(entry.status) || llmHistory.value.some(x => x.serverJobId === job.id)) {
				await archiveLlmTask(entry);
			}
		}
	} catch {
		// server-provided LLM may be unavailable or the role may not allow it
	}
}

let lastShowRequestAt = 0;
let showRequestChain: Promise<void> = Promise.resolve();

function scheduleShowRequest<T>(request: () => Promise<T>): Promise<T> {
	const run = showRequestChain.then(async () => {
		const waitMs = SHOW_REQUEST_MIN_INTERVAL_MS - (now() - lastShowRequestAt);
		if (waitMs > 0) await new Promise(resolve => window.setTimeout(resolve, waitMs));
		lastShowRequestAt = now();
		return await request();
	});
	showRequestChain = run.then(() => undefined, () => undefined);
	return run;
}

export async function refreshServerLlmJob(jobId: string): Promise<ServerLlmJob | null> {
	try {
		const response = await scheduleShowRequest(() => misskeyApi('notes/llm-jobs/show', { jobId })) as { job: ServerLlmJob };
		updateFromServerJob(response.job);
		return response.job;
	} catch {
		return null;
	}
}

function createJobError(job: ServerLlmJob): Error {
	const error = new Error(job.errorMessage ?? 'LLM job failed.') as Error & { code?: string };
	error.code = job.errorCode ?? 'LLM_JOB_FAILED';
	return error;
}

export async function runServerLlmJob(options: GenerateLLMOptions, args: {
	text: string;
	prompt: string;
	fileUris?: string[];
	expectedDestinationId?: string;
}): Promise<LLMResponse> {
	hookLlmJobStream();
	if (options.signal?.aborted) throw options.signal.reason ?? new DOMException('Aborted', 'AbortError');
	const createPromise = misskeyApi('notes/llm-jobs/create', {
		purpose: options.usagePurpose ?? 'other',
		text: args.text,
		prompt: args.prompt,
		fileUris: args.fileUris && args.fileUris.length > 0 ? args.fileUris.slice(0, 4) : undefined,
		...(args.expectedDestinationId != null ? { expectedDestinationId: args.expectedDestinationId } : {}),
	}) as Promise<{ job: ServerLlmJob }>;

	let created: { job: ServerLlmJob };
	if (options.signal == null) {
		created = await createPromise;
	} else {
		const signal = options.signal;
		let onAbort: (() => void) | undefined;
		const aborted = new Promise<never>((_resolve, reject) => {
			onAbort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
			if (signal.aborted) onAbort();
			else signal.addEventListener('abort', onAbort, { once: true });
		});
		try {
			created = await Promise.race([createPromise, aborted]);
		} catch (error) {
			if (signal.aborted) {
				void createPromise.then(response => {
					updateFromServerJob(response.job);
					return cancelServerLlmJob(response.job.id);
				}).catch(() => {});
			}
			throw error;
		} finally {
			if (onAbort != null) signal.removeEventListener('abort', onAbort);
		}
	}

	let latest = created.job;
	updateFromServerJob(latest);
	const startedAt = now();
	const watcher = (job: ServerLlmJob) => {
		if (job.id === latest.id && !(isTerminal(latest.status) && !isTerminal(job.status))) latest = job;
	};
	watchedJobs.set(latest.id, watcher);

	try {
		while (!isTerminal(latest.status)) {
			if (options.signal?.aborted) {
				void cancelServerLlmJob(latest.id).catch(() => {});
				throw options.signal.reason ?? new DOMException('Aborted', 'AbortError');
			}
			if (now() - startedAt > POLL_TIMEOUT_MS) throw createJobError({ ...latest, errorCode: 'LLM_JOB_TIMEOUT', errorMessage: 'LLM job did not complete in time.' });
			const waitStartedAt = now();
			while (!isTerminal(latest.status) && !options.signal?.aborted && now() - waitStartedAt < POLL_INTERVAL_MS) {
				await new Promise(resolve => window.setTimeout(resolve, 250));
			}
			if (isTerminal(latest.status) || options.signal?.aborted) continue;
			const refreshed = await refreshServerLlmJob(latest.id);
			if (refreshed != null && !(isTerminal(latest.status) && !isTerminal(refreshed.status))) latest = refreshed;
		}
		if (latest.status !== 'succeeded' || latest.result == null) throw createJobError(latest);
		return latest.result;
	} finally {
		watchedJobs.delete(latest.id);
	}
}

export function trackDirectLlmTask<T>(purpose: string, promise: Promise<T>): Promise<T> {
	const entry: LlmTaskHistoryEntry = {
		id: `direct:${genId()}`,
		mode: 'direct',
		purpose,
		status: 'running',
		createdAt: now(),
		updatedAt: now(),
		ownerId: directOwnerId,
		ownerHeartbeatAt: now(),
	};
	upsertActive(entry);
	void archiveLlmTask(entry);
	const heartbeat = window.setInterval(() => {
		void archiveLlmTask({ ...entry, ownerHeartbeatAt: now() });
	}, DIRECT_OWNER_HEARTBEAT_MS);
	promise.then(result => {
		void archiveLlmTask({
			...entry,
			status: 'succeeded',
			updatedAt: now(),
			result: result as LLMResponse,
		});
	}).catch(error => {
		void archiveLlmTask({
			...entry,
			status: error instanceof DOMException && error.name === 'AbortError' ? 'canceled' : 'failed',
			updatedAt: now(),
			errorMessage: error instanceof Error ? error.message : String(error),
		});
	}).finally(() => {
		window.clearInterval(heartbeat);
		llmActiveTasks.value = llmActiveTasks.value.filter(x => x.id !== entry.id);
	});
	return promise;
}

export async function cancelServerLlmJob(jobId: string): Promise<void> {
	const response = await misskeyApi('notes/llm-jobs/cancel', { jobId }) as { job: ServerLlmJob };
	if (response.job.status === 'succeeded') {
		// cancel responses omit the generated result. A job that completed before the
		// cancellation request must be read back through the full show response.
		await refreshServerLlmJob(jobId);
		return;
	}
	updateFromServerJob(response.job);
}
