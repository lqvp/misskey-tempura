/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { In } from 'typeorm';
import { ScheduledNoteDeleteProcessorService } from '@/queue/processors/ScheduledNoteDeleteProcessorService.js';

function setup(options: {
	referencedCount?: number;
	recapReferencedCount?: number;
} = {}) {
	const note = { id: 'note-1', userId: 'user-1' };
	const user = { id: 'user-1' };
	const queryBuilder = {
		where: vi.fn().mockReturnThis(),
		getCount: vi.fn(async () => options.referencedCount ?? 0),
	};
	const notesRepository = {
		findOneBy: vi.fn(async () => note),
		createQueryBuilder: vi.fn(() => queryBuilder),
	};
	const usersRepository = {
		findOneBy: vi.fn(async () => user),
	};
	const driveFilesRepository = {
		findBy: vi.fn(async () => [{ id: 'file-1' }]),
	};
	const annualRecapsRepository = {
		countBy: vi.fn(async () => options.recapReferencedCount ?? 0),
	};
	const db = {
		createQueryRunner: vi.fn(() => ({
			connect: vi.fn(async () => {}),
			release: vi.fn(async () => {}),
			manager: {
				findOneBy: vi.fn(async () => user),
			},
		})),
	};
	const noteDeleteService = {
		delete: vi.fn(async () => {}),
	};
	const noteMakePrivateService = {
		makePrivate: vi.fn(async () => {}),
	};
	const driveService = {
		deleteFileImmediately: vi.fn(async () => {}),
	};
	const roleService = {
		getUserPolicies: vi.fn(async () => ({ forceMonoIcon: false })),
	};
	const logger = { info: vi.fn() };
	const service = new ScheduledNoteDeleteProcessorService(
		notesRepository as any,
		usersRepository as any,
		driveFilesRepository as any,
		annualRecapsRepository as any,
		db as any,
		noteDeleteService as any,
		noteMakePrivateService as any,
		driveService as any,
		roleService as any,
		{ logger: { createSubLogger: () => logger } } as any,
	);

	return {
		service,
		note,
		user,
		notesRepository,
		driveFilesRepository,
		annualRecapsRepository,
		noteDeleteService,
		noteMakePrivateService,
		driveService,
	};
}

function createJob(data: Record<string, unknown>) {
	return { data } as any;
}

describe('ScheduledNoteDeleteProcessorService', () => {
	test('isScheduledForPrivateのジョブはmakePrivateへ委譲し、添付ファイル削除はしない', async () => {
		const fixture = setup();

		await fixture.service.process(createJob({
			noteId: 'note-1',
			fileIds: ['file-1'],
			isScheduledForPrivate: true,
		}));

		expect(fixture.noteMakePrivateService.makePrivate).toHaveBeenCalledExactlyOnceWith(fixture.user, fixture.note);
		expect(fixture.noteDeleteService.delete).not.toHaveBeenCalled();
		expect(fixture.driveFilesRepository.findBy).not.toHaveBeenCalled();
		expect(fixture.driveService.deleteFileImmediately).not.toHaveBeenCalled();
	});

	test('削除ジョブはdeleteへ委譲し、他ノートから参照されていない添付ファイルを削除する', async () => {
		const fixture = setup({ referencedCount: 0 });

		await fixture.service.process(createJob({
			noteId: 'note-1',
			fileIds: ['file-1'],
		}));

		expect(fixture.noteDeleteService.delete).toHaveBeenCalledExactlyOnceWith(fixture.user, fixture.note);
		expect(fixture.noteMakePrivateService.makePrivate).not.toHaveBeenCalled();
		expect(fixture.driveFilesRepository.findBy).toHaveBeenCalledExactlyOnceWith({
			id: In(['file-1']),
			userId: 'user-1',
		});
		expect(fixture.driveService.deleteFileImmediately).toHaveBeenCalledExactlyOnceWith({ id: 'file-1' }, false, fixture.user);
	});

	test('添付ファイルが年末振り返り画像から参照されている場合はファイル削除をスキップする', async () => {
		const fixture = setup({ recapReferencedCount: 1 });

		await fixture.service.process(createJob({
			noteId: 'note-1',
			fileIds: ['file-1'],
		}));

		expect(fixture.noteDeleteService.delete).toHaveBeenCalledOnce();
		expect(fixture.annualRecapsRepository.countBy).toHaveBeenCalledExactlyOnceWith({ imageFileId: 'file-1' });
		expect(fixture.driveService.deleteFileImmediately).not.toHaveBeenCalled();
	});

	test('添付ファイルが他ノートから参照されている場合はファイル削除をスキップする', async () => {
		const fixture = setup({ referencedCount: 1 });

		await fixture.service.process(createJob({
			noteId: 'note-1',
			fileIds: ['file-1'],
		}));

		expect(fixture.noteDeleteService.delete).toHaveBeenCalledOnce();
		expect(fixture.driveService.deleteFileImmediately).not.toHaveBeenCalled();
	});
});
