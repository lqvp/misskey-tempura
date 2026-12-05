/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import type { MiNote } from '@/models/Note.js';
import {
	MakePrivateInvalidRangeError,
	NoteMakePrivateService,
	TooManyMakePrivateTargetsError,
} from '@tempura/backend/core/NoteMakePrivateService.js';

function createNote(id: string, overrides: Record<string, unknown> = {}): MiNote {
	return {
		id,
		userId: 'user-1',
		visibility: 'public',
		...overrides,
	} as MiNote;
}

function createQueryBuilder(notes: MiNote[] = []) {
	return {
		where: vi.fn().mockReturnThis(),
		andWhere: vi.fn().mockReturnThis(),
		select: vi.fn().mockReturnThis(),
		orderBy: vi.fn().mockReturnThis(),
		take: vi.fn().mockReturnThis(),
		getCount: vi.fn(async () => notes.length),
		getMany: vi.fn(async () => notes),
	};
}

function createService(notes: MiNote[] = []) {
	const queryBuilder = createQueryBuilder(notes);
	const notesRepository = {
		createQueryBuilder: vi.fn(() => queryBuilder),
		findBy: vi.fn(async () => notes),
		update: vi.fn(async () => ({})),
	};
	const redis = {
		set: vi.fn(async () => 'OK'),
		eval: vi.fn(async () => 1),
	};
	const idService = {
		gen: vi.fn((time: number) => `id-${time}`),
		genMinimum: vi.fn((time: number) => `minimum-${time}`),
	};
	const noteWithdrawalService = {
		withdrawForMakePrivate: vi.fn(async (_user: unknown, _note: MiNote) => true),
	};
	const service = new NoteMakePrivateService(
		notesRepository as any,
		redis as any,
		idService as any,
		noteWithdrawalService as any,
	);

	return {
		service,
		queryBuilder,
		notesRepository,
		redis,
		noteWithdrawalService,
	};
}

const user = { id: 'user-1', host: null, uri: null, isBot: false };

describe('NoteMakePrivateService', () => {
	test('invalid range rejects count and execution planning', async () => {
		const fixture = createService();

		await expect(fixture.service.countTargets(user, 100, 100)).rejects.toBeInstanceOf(MakePrivateInvalidRangeError);
		await expect(fixture.service.createExecutionPlan(user, 200, 100)).rejects.toBeInstanceOf(MakePrivateInvalidRangeError);
	});

	test('execution plan snapshots target ids in ascending query order and rejects 501 targets', async () => {
		const notes = Array.from({ length: 501 }, (_, i) => createNote(`note-${i}`));
		const fixture = createService(notes);

		await expect(fixture.service.createExecutionPlan(user, 0, 100)).rejects.toBeInstanceOf(TooManyMakePrivateTargetsError);
		expect(fixture.queryBuilder.orderBy).toHaveBeenCalledWith('note.id', 'ASC');
		expect(fixture.queryBuilder.take).toHaveBeenCalledWith(501);
	});

	test('execution plan returns target ids for valid target count', async () => {
		const notes = [createNote('note-1'), createNote('note-2')];
		const fixture = createService(notes);

		await expect(fixture.service.createExecutionPlan(user, 0, 100)).resolves.toEqual({
			count: 2,
			targetNoteIds: ['note-1', 'note-2'],
		});
		expect(fixture.queryBuilder.andWhere).toHaveBeenCalledWith('note.id > :sinceId', { sinceId: 'minimum-0' });
	});

	test('future ranges are empty without wrapping id boundaries into the past', async () => {
		const fixture = createService([createNote('note-1')]);
		const sinceDate = Date.now() + 60000;
		const untilDate = sinceDate + 60000;

		await expect(fixture.service.countTargets(user, sinceDate, untilDate)).resolves.toBe(0);
		await expect(fixture.service.listTargets(user, sinceDate, untilDate, 'ASC', 5)).resolves.toEqual([]);
		await expect(fixture.service.createExecutionPlan(user, sinceDate, untilDate)).resolves.toEqual({
			count: 0,
			targetNoteIds: [],
		});
		expect(fixture.notesRepository.createQueryBuilder).not.toHaveBeenCalled();
	});

	test('executeMany isolates per-note failures and reports successful, skipped, and failed notes', async () => {
		const notes = [createNote('note-1'), createNote('note-2'), createNote('note-3')];
		const fixture = createService(notes);
		fixture.noteWithdrawalService.withdrawForMakePrivate.mockImplementation(async (_user: unknown, note: MiNote) => {
			if (note.id === 'note-2') throw new Error('withdraw failed');
			if (note.id === 'note-3') return false;
			return true;
		});

		await expect(fixture.service.executeMany(user, ['note-1', 'note-2', 'note-3', 'missing', 'note-1'])).resolves.toEqual({
			total: 4,
			succeeded: 1,
			skipped: 2,
			failed: ['note-2'],
		});
		expect(fixture.notesRepository.update).toHaveBeenCalledTimes(1);
		expect(fixture.notesRepository.update).toHaveBeenCalledWith('note-1', { visibility: 'specified' });
	});

	test('executeMany skips already-private notes without processing them again', async () => {
		const notes = [createNote('note-1'), createNote('note-2', { visibility: 'specified' })];
		const fixture = createService(notes);

		await expect(fixture.service.executeMany(user, ['note-1', 'note-2'])).resolves.toEqual({
			total: 2,
			succeeded: 1,
			skipped: 1,
			failed: [],
		});
		expect(fixture.noteWithdrawalService.withdrawForMakePrivate).toHaveBeenCalledTimes(1);
		expect(fixture.noteWithdrawalService.withdrawForMakePrivate).toHaveBeenCalledWith(user, notes[0], expect.any(Object));
	});

	test('cooldown uses redis NX lock and can be released', async () => {
		const fixture = createService();

		await expect(fixture.service.acquireCooldown('user-1', 'cooldown-token')).resolves.toBe(true);
		expect(fixture.redis.set).toHaveBeenCalledWith('make-private-many:cooldown:user-1', 'cooldown-token', 'PX', 3600000, 'NX');
		await fixture.service.releaseCooldown('user-1', 'cooldown-token');
		expect(fixture.redis.eval).toHaveBeenCalledWith(expect.stringContaining('redis.call("get", KEYS[1])'), 1, 'make-private-many:cooldown:user-1', 'cooldown-token');
	});
});
