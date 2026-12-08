/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import type { MiMeta } from '@/models/_.js';
import type { MiUser } from '@/models/User.js';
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
		const row = this.rows.get(this.params.id);
		if (row == null) return { affected: 0 };
		let matches = true;
		if (this.condition.includes('cancelRequested')) {
			matches = row.status === 'queued' && !row.cancelRequested;
		} else if (this.condition.includes('activeStatuses')) {
			matches = ['queued', 'running'].includes(row.status);
		} else if (this.condition.includes('status = :status')) {
			matches = row.status === this.params.status;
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
		createQueryBuilder: () => ({
			update: () => new FakeUpdateBuilder(rows),
		}),
		delete: vi.fn(),
	};
	const service = new LlmJobService(
		META,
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
		new LlmJobCancellationService(),
	);
	return { service, rows, queueAdds, streamEvents, notifications };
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
});
