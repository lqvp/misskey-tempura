/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import type { MiMeta } from '@/models/_.js';
import { MiUser } from '@/models/User.js';
import { MiLlmJob } from '@/models/LlmJob.js';
import { LlmJobCancellationService, LlmJobService } from '@/core/LlmJobService.js';

const USER = { id: 'user1' } as MiUser;
const META = {
	serverOpenAIEnabled: true,
	serverOpenAIBaseURL: 'https://llm.example.com/v1',
	serverOpenAIDestinationKey: 'a'.repeat(64),
} as unknown as MiMeta;

class FakeUpdateBuilder {
	private values: Partial<MiLlmJob> = {};
	private condition = '';
	private params: Record<string, any> = {};

	constructor(private rows: Map<string, MiLlmJob>) {}

	public set(values: Partial<MiLlmJob>): this {
		this.values = values;
		return this;
	}

	public where(condition: string, params: Record<string, any>): this {
		this.condition = condition;
		this.params = params;
		return this;
	}

	public execute(): { affected: number } {
		if (this.condition.includes('id IN')) {
			let affected = 0;
			for (const id of this.params.ids ?? []) {
				const row = this.rows.get(id);
				if (row == null) continue;
				Object.assign(row, this.values);
				affected++;
			}
			return { affected };
		}
		const row = this.rows.get(this.params.id);
		if (row == null) return { affected: 0 };
		let matches = true;
		if (this.condition.includes('activeStatuses')) {
			matches = ['queued', 'running'].includes(row.status);
		}
		if (this.condition.includes('status = :status')) {
			matches = matches && row.status === this.params.status;
		}
		if (this.condition.includes('"cancelRequested" = false')) {
			matches = matches && !row.cancelRequested;
		}
		if (!matches) return { affected: 0 };
		Object.assign(row, this.values);
		return { affected: 1 };
	}
}

function makeService() {
	const rows = new Map<string, MiLlmJob>();
	const queueAdds: Array<{ name: string; data: unknown; options: Record<string, unknown> }> = [];
	const streamEvents: Array<{ userId: string; event: string; payload: unknown }> = [];
	const notifications: Array<{ userId: string; type: string; body: unknown }> = [];
	const repository = {
		insertOne: async (entity: MiLlmJob) => {
			rows.set(entity.id, { ...entity });
			return entity;
		},
		findOneBy: async (where: Record<string, unknown>) => {
			const row = rows.get(where.id as string);
			return row != null && (where.userId == null || row.userId === where.userId) ? { ...row } : null;
		},
		find: async (options: { where: { userId: string } }) => {
			return [...rows.values()].filter(row => row.userId === options.where.userId).map(row => ({ ...row }));
		},
		createQueryBuilder: () => ({
			update: () => new FakeUpdateBuilder(rows),
		}),
		delete: vi.fn(async (criteria: { userId?: string }) => {
			if (criteria.userId == null) return;
			for (const row of [...rows.values()]) {
				if (row.userId === criteria.userId) rows.delete(row.id);
			}
		}),
	};
	const cancellationService = new LlmJobCancellationService();
	const users = new Map<string, { id: string; isDeleted: boolean }>([[USER.id, { id: USER.id, isDeleted: false }]]);
	const masterManager = {
		findOneBy: async (entity: unknown, where: Record<string, unknown>) => {
			if (entity === MiUser) return users.get(where.id as string) ?? null;
			return repository.findOneBy(where);
		},
		find: async (_entity: unknown, options: { where: { userId: string } }) => repository.find(options),
	};
	const db = {
		createQueryRunner: () => ({
			manager: masterManager,
			release: async () => {},
		}),
	};
	const service = new LlmJobService(
		META,
		db as never,
		repository as never,
		{
			add: async (name: string, data: unknown, options: Record<string, unknown>) => {
				queueAdds.push({ name, data, options });
				return {};
			},
			remove: async () => undefined,
		} as never,
		{ gen: () => `job${rows.size + 1}` } as never,
		{
			publishMainStream: (userId: string, event: string, payload: unknown) => {
				streamEvents.push({ userId, event, payload });
			},
		} as never,
		{
			createNotification: (userId: string, type: string, body: unknown) => {
				notifications.push({ userId, type, body });
			},
		} as never,
		cancellationService,
	);
	return { service, rows, users, queueAdds, streamEvents, notifications, cancellationService };
}

describe('LlmJobService', () => {
	test('queues only the job id and keeps the input in the controlled job row', async () => {
		const { service, rows, queueAdds } = makeService();
		const job = await service.create(USER, {
			text: 'note text',
			prompt: 'summarize',
			purpose: 'note-summary',
			fileUris: ['https://example.com/image.png'],
		});

		expect(queueAdds).toHaveLength(1);
		expect(queueAdds[0].data).toEqual({ jobId: job.id });
		expect(JSON.stringify(queueAdds[0])).not.toContain('note text');
		expect(rows.get(job.id)?.inputText).toBe('note text');
	});

	test('rejects creating a job for a deleted user', async () => {
		const { service, users, queueAdds } = makeService();
		const user = users.get(USER.id);
		if (user == null) throw new Error('missing user');
		user.isDeleted = true;

		await expect(service.create(USER, {
			text: 'note text',
			prompt: 'summarize',
			purpose: 'note-summary',
		})).rejects.toMatchObject({ code: 'ACCOUNT_DELETED' });
		expect(queueAdds).toHaveLength(0);
	});

	test('terminal transition clears input payload and emits no result in notification or stream payload', async () => {
		const { service, rows, streamEvents, notifications } = makeService();
		const job = await service.create(USER, {
			text: 'note text',
			prompt: 'summarize',
			purpose: 'note-summary',
			fileUris: ['https://example.com/image.png'],
		});

		const terminal = await service.markTerminal(job, 'succeeded', {
			result: { choices: [{ message: { content: 'generated secret' } }] },
			model: 'test-model',
			upstreamOutcome: 'succeeded',
		});

		expect(terminal.status).toBe('succeeded');
		expect(rows.get(job.id)).toMatchObject({
			inputText: null,
			prompt: null,
			fileUris: null,
		});
		expect(notifications).toHaveLength(1);
		expect(JSON.stringify(notifications[0])).not.toContain('generated secret');
		expect(JSON.stringify(streamEvents.at(-1))).not.toContain('generated secret');
	});

	test('pack can omit the generated result for mutation responses', async () => {
		const { service } = makeService();
		const job = await service.create(USER, {
			text: 'note text',
			prompt: 'summarize',
			purpose: 'note-summary',
		});
		const terminal = await service.markTerminal(job, 'succeeded', {
			result: { choices: [{ message: { content: 'generated secret' } }] },
			model: 'test-model',
			upstreamOutcome: 'succeeded',
		});

		const packed = service.pack(terminal, { includeResult: false });
		expect(JSON.stringify(packed)).not.toContain('generated secret');
		expect(packed.result).toBeUndefined();
	});

	test('deleting user jobs cancels active work and removes terminal rows', async () => {
		const { service, rows, cancellationService } = makeService();
		const terminalJob = await service.create(USER, {
			text: 'terminal text',
			prompt: 'summarize',
			purpose: 'note-summary',
		});
		await service.markTerminal(terminalJob, 'succeeded', {
			result: { choices: [{ message: { content: 'terminal result' } }] },
			upstreamOutcome: 'succeeded',
		});
		const active = await service.create(USER, {
			text: 'active text',
			prompt: 'summarize',
			purpose: 'note-summary',
		});
		const controller = cancellationService.register(active.id);

		expect(rows.size).toBe(2);
		await service.deleteUserJobs(USER.id);

		expect(controller.signal.aborted).toBe(true);
		expect(rows.size).toBe(0);
	});

	test('a canceled queued job cannot transition back to running', async () => {
		const { service, rows } = makeService();
		const job = await service.create(USER, {
			text: 'note text',
			prompt: 'summarize',
			purpose: 'note-summary',
		});

		const canceled = await service.cancel(USER.id, job.id);
		expect(canceled.status).toBe('canceled');

		const running = await service.markRunning(job);
		expect(running.status).toBe('canceled');
		expect(rows.get(job.id)?.startedAt).toBeNull();
	});

	test('a cancellation saved before terminal completion wins over success', async () => {
		const { service, rows } = makeService();
		const job = await service.create(USER, {
			text: 'note text',
			prompt: 'summarize',
			purpose: 'note-summary',
		});
		const running = await service.markRunning(job);
		const row = rows.get(job.id);
		if (row == null) throw new Error('missing row');
		row.cancelRequested = true;

		const terminal = await service.markTerminal(running, 'succeeded', {
			result: { choices: [{ message: { content: 'generated result' } }] },
			upstreamOutcome: 'succeeded',
		});

		expect(terminal.status).toBe('canceled');
		expect(terminal.errorCode).toBe('CANCELED');
		expect(rows.get(job.id)?.result).toBeNull();
	});
});
