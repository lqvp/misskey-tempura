/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { MakePrivateManyProcessorService } from '@tempura/backend/queue/processors/MakePrivateManyProcessorService.js';

function createService() {
	const usersRepository = {
		findOneBy: vi.fn(async (): Promise<any> => ({ id: 'user-1' })),
	};
	const noteMakePrivateService = {
		createExecutionPlan: vi.fn(async () => ({ count: 2, targetNoteIds: ['note-1', 'note-2'] })),
		executeMany: vi.fn(async (): Promise<any> => ({ total: 2, succeeded: 2, skipped: 0, failed: [] })),
		releaseCooldown: vi.fn(async () => {}),
	};
	const notificationService = {
		createNotification: vi.fn(async () => ({})),
	};
	const metaService = {
		fetch: vi.fn(async () => ({ iconUrl: null })),
	};
	const queueLoggerService = {
		logger: {
			createSubLogger: vi.fn(() => ({
				info: vi.fn(),
				succ: vi.fn(),
				warn: vi.fn(),
			})),
		},
	};
	const service = new MakePrivateManyProcessorService(
		usersRepository as any,
		noteMakePrivateService as any,
		notificationService as any,
		metaService as any,
		queueLoggerService as any,
	);

	return {
		service,
		usersRepository,
		noteMakePrivateService,
		notificationService,
	};
}

function createJob(data: Record<string, unknown>, attemptsMade = 0, attempts = 2) {
	return {
		data,
		attemptsMade,
		opts: { attempts },
	} as any;
}

describe('MakePrivateManyProcessorService', () => {
	test('snapshot target ids are executed without rescanning the range', async () => {
		const fixture = createService();

		await fixture.service.process(createJob({
			user: { id: 'user-1' },
			sinceDate: 0,
			untilDate: 100,
			targetNoteIds: ['note-3'],
		}));

		expect(fixture.noteMakePrivateService.createExecutionPlan).not.toHaveBeenCalled();
		expect(fixture.noteMakePrivateService.executeMany).toHaveBeenCalledWith(expect.objectContaining({ id: 'user-1' }), ['note-3']);
		expect(fixture.notificationService.createNotification).toHaveBeenCalledWith('user-1', 'app', expect.objectContaining({
			customHeader: '[システム通知] ノートの一括非公開化完了',
		}));
	});

	test('legacy range payload falls back to creating an execution plan', async () => {
		const fixture = createService();

		await fixture.service.process(createJob({
			user: { id: 'user-1' },
			sinceDate: 0,
			untilDate: 100,
		}));

		expect(fixture.noteMakePrivateService.createExecutionPlan).toHaveBeenCalledWith(expect.objectContaining({ id: 'user-1' }), 0, 100);
		expect(fixture.noteMakePrivateService.executeMany).toHaveBeenCalledWith(expect.objectContaining({ id: 'user-1' }), ['note-1', 'note-2']);
	});

	test('partial failures throw for retry and only notify on the final attempt', async () => {
		const fixture = createService();
		fixture.noteMakePrivateService.executeMany.mockResolvedValue({ total: 2, succeeded: 1, skipped: 0, failed: ['note-2'] });
		const jobData = {
			user: { id: 'user-1' },
			sinceDate: 0,
			untilDate: 100,
			targetNoteIds: ['note-1', 'note-2'],
			cooldownToken: 'cooldown-token',
		};

		await expect(fixture.service.process(createJob(jobData, 0, 2))).rejects.toThrow('failed to make 1/2 notes private');
		expect(fixture.notificationService.createNotification).not.toHaveBeenCalled();

		await expect(fixture.service.process(createJob(jobData, 1, 2))).rejects.toThrow('failed to make 1/2 notes private');
		expect(fixture.notificationService.createNotification).toHaveBeenCalledWith('user-1', 'app', expect.objectContaining({
			customHeader: '[システム通知] ノートの一括非公開化で一部失敗',
		}));
		expect(fixture.noteMakePrivateService.releaseCooldown).toHaveBeenCalledWith('user-1', 'cooldown-token');
	});

	test('missing users release the job cooldown ownership token', async () => {
		const fixture = createService();
		fixture.usersRepository.findOneBy.mockResolvedValue(null);

		await fixture.service.process(createJob({
			user: { id: 'user-1' },
			sinceDate: 0,
			untilDate: 100,
			targetNoteIds: ['note-1'],
			cooldownToken: 'cooldown-token',
		}));

		expect(fixture.noteMakePrivateService.executeMany).not.toHaveBeenCalled();
		expect(fixture.noteMakePrivateService.releaseCooldown).toHaveBeenCalledWith('user-1', 'cooldown-token');
	});
});
