/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import type { MiNote } from '@/models/Note.js';
import { NoteWithdrawalService, type NoteWithdrawalUser } from '@tempura/backend/core/NoteWithdrawalService.js';

function createUser(overrides: Partial<NoteWithdrawalUser> = {}): NoteWithdrawalUser {
	return {
		id: 'user-1',
		uri: null,
		host: null,
		isBot: false,
		...overrides,
	};
}

function createNote(overrides: Record<string, unknown> = {}): MiNote {
	return {
		id: 'note-1',
		userId: 'user-1',
		visibility: 'public',
		visibleUserIds: [],
		localOnly: false,
		mentionedRemoteUsers: '[]',
		renoteId: null,
		renoteUserId: null,
		replyId: null,
		text: 'hello',
		cw: null,
		hasPoll: false,
		fileIds: [],
		...overrides,
	} as unknown as MiNote;
}

function createQueryBuilder() {
	return {
		leftJoinAndSelect: vi.fn().mockReturnThis(),
		where: vi.fn().mockReturnThis(),
		andWhere: vi.fn().mockReturnThis(),
		getMany: vi.fn(async () => []),
	};
}

function createService() {
	const content = { type: 'WithdrawalContent' };
	const usersRepository = {
		find: vi.fn(async () => []),
	};
	const notesRepository = {
		findOneBy: vi.fn(async (): Promise<MiNote | null> => null),
		createQueryBuilder: vi.fn(() => createQueryBuilder()),
	};
	const userEntityService = {
		isLocalUser: vi.fn((user: NoteWithdrawalUser) => user.host == null),
		isRemoteUser: vi.fn((user: NoteWithdrawalUser) => user.host != null),
	};
	const globalEventService = {
		publishNoteStream: vi.fn(),
	};
	const relayService = {
		deliverToRelays: vi.fn(async () => {}),
	};
	const apRendererService = {
		addContext: vi.fn(() => content),
		renderAnnounce: vi.fn((object: string, note: MiNote) => ({ type: 'Announce', object, noteId: note.id })),
		renderDelete: vi.fn((object: unknown) => ({ type: 'Delete', object })),
		renderTombstone: vi.fn((id: string) => ({ type: 'Tombstone', id })),
		renderUndo: vi.fn((object: unknown) => ({ type: 'Undo', object })),
	};
	const apDeliverManagerService = {
		deliverToFollowers: vi.fn(async () => {}),
		deliverToUsers: vi.fn(async () => {}),
	};
	const searchService = {
		unindexNote: vi.fn(async () => {}),
	};
	const service = new NoteWithdrawalService(
		{ url: 'https://example.test' } as any,
		usersRepository as any,
		notesRepository as any,
		userEntityService as any,
		globalEventService as any,
		relayService as any,
		apRendererService as any,
		apDeliverManagerService as any,
		searchService as any,
	);

	return {
		service,
		content,
		usersRepository,
		notesRepository,
		globalEventService,
		relayService,
		apRendererService,
		apDeliverManagerService,
		searchService,
	};
}

async function flushDelivery(): Promise<void> {
	await new Promise(resolve => setImmediate(resolve));
	await new Promise(resolve => setImmediate(resolve));
}

describe('NoteWithdrawalService', () => {
	describe('withdrawForDeletion', () => {
		test('削除ではstream event・連合Delete・追加副作用・search unindexを現行順で実行する', async () => {
			const fixture = createService();
			const user = createUser();
			const note = createNote();
			const deletedAt = new Date('2026-01-01T00:00:00Z');
			const beforeSearchIndexRemoval = vi.fn();

			await fixture.service.withdrawForDeletion(user, note, {
				deletedAt,
				quiet: false,
				beforeSearchIndexRemoval,
			});

			expect(fixture.globalEventService.publishNoteStream).toHaveBeenCalledExactlyOnceWith(note, 'deleted', { deletedAt });
			expect(fixture.apRendererService.renderTombstone).toHaveBeenCalledExactlyOnceWith('https://example.test/notes/note-1');
			expect(fixture.apRendererService.renderDelete).toHaveBeenCalledOnce();
			expect(fixture.apRendererService.renderUndo).not.toHaveBeenCalled();
			expect(fixture.apDeliverManagerService.deliverToFollowers).toHaveBeenCalledExactlyOnceWith(user, fixture.content);
			expect(fixture.relayService.deliverToRelays).toHaveBeenCalledExactlyOnceWith(user, fixture.content);
			expect(beforeSearchIndexRemoval).toHaveBeenCalledOnce();
			expect(fixture.searchService.unindexNote).toHaveBeenCalledExactlyOnceWith(note);

			const publishOrder = fixture.globalEventService.publishNoteStream.mock.invocationCallOrder[0];
			const beforeOrder = beforeSearchIndexRemoval.mock.invocationCallOrder[0];
			const unindexOrder = fixture.searchService.unindexNote.mock.invocationCallOrder[0];
			expect(publishOrder).toBeLessThan(beforeOrder);
			expect(beforeOrder).toBeLessThan(unindexOrder);

			await flushDelivery();
			expect(fixture.apDeliverManagerService.deliverToUsers).toHaveBeenCalledExactlyOnceWith(user, fixture.content, []);
		});

		test('pure renoteの削除ではDeleteではなくUndo Announceを組み立てる', async () => {
			const fixture = createService();
			const user = createUser();
			const renote = createNote({
				id: 'renote-1',
				renoteId: 'target-1',
				text: null,
			});
			const target = createNote({
				id: 'target-1',
				uri: null,
			});
			fixture.notesRepository.findOneBy.mockResolvedValue(target);

			await fixture.service.withdrawForDeletion(user, renote, {
				deletedAt: new Date(),
				quiet: false,
			});

			expect(fixture.notesRepository.findOneBy).toHaveBeenCalledExactlyOnceWith({ id: 'target-1' });
			expect(fixture.apRendererService.renderAnnounce).toHaveBeenCalledExactlyOnceWith('https://example.test/notes/target-1', renote);
			expect(fixture.apRendererService.renderUndo).toHaveBeenCalledOnce();
			expect(fixture.apRendererService.renderDelete).not.toHaveBeenCalled();
		});

		test('localOnlyでも削除stream eventとsearch unindexは実行し、連合配送はしない', async () => {
			const fixture = createService();
			const note = createNote({ localOnly: true });

			await fixture.service.withdrawForDeletion(createUser(), note, {
				deletedAt: new Date(),
				quiet: false,
			});

			expect(fixture.globalEventService.publishNoteStream).toHaveBeenCalledExactlyOnceWith(note, 'deleted', expect.any(Object));
			expect(fixture.searchService.unindexNote).toHaveBeenCalledExactlyOnceWith(note);
			expect(fixture.apRendererService.renderDelete).not.toHaveBeenCalled();
			expect(fixture.apDeliverManagerService.deliverToFollowers).not.toHaveBeenCalled();
		});

		test('quietではstream event・連合配送・追加副作用を抑止し、search unindexだけ実行する', async () => {
			const fixture = createService();
			const note = createNote();
			const beforeSearchIndexRemoval = vi.fn();

			await fixture.service.withdrawForDeletion(createUser(), note, {
				deletedAt: new Date(),
				quiet: true,
				beforeSearchIndexRemoval,
			});

			expect(fixture.globalEventService.publishNoteStream).not.toHaveBeenCalled();
			expect(fixture.apRendererService.renderDelete).not.toHaveBeenCalled();
			expect(beforeSearchIndexRemoval).not.toHaveBeenCalled();
			expect(fixture.searchService.unindexNote).toHaveBeenCalledExactlyOnceWith(note);
		});
	});

	describe('withdrawForMakePrivate', () => {
		test('非公開化では連合可能なローカルノートにだけmadePrivate stream eventを送る', async () => {
			const fixture = createService();
			const user = createUser();
			const note = createNote();
			const deletedAt = new Date('2026-01-01T00:00:00Z');

			const result = await fixture.service.withdrawForMakePrivate(user, note, {
				deletedAt,
				quiet: false,
			});

			expect(result).toBe(true);
			expect(fixture.globalEventService.publishNoteStream).toHaveBeenCalledExactlyOnceWith(note, 'madePrivate', { deletedAt });
			expect(fixture.apRendererService.renderDelete).toHaveBeenCalledOnce();
			expect(fixture.searchService.unindexNote).toHaveBeenCalledExactlyOnceWith(note);
		});

		test('localOnlyの非公開化ではstream eventと連合配送を抑止し、search unindexは実行する', async () => {
			const fixture = createService();
			const note = createNote({ localOnly: true });

			const result = await fixture.service.withdrawForMakePrivate(createUser(), note, {
				deletedAt: new Date(),
				quiet: false,
			});

			expect(result).toBe(true);
			expect(fixture.globalEventService.publishNoteStream).not.toHaveBeenCalled();
			expect(fixture.apRendererService.renderDelete).not.toHaveBeenCalled();
			expect(fixture.searchService.unindexNote).toHaveBeenCalledExactlyOnceWith(note);
		});

		test('リモートユーザーのノートは非公開化しない', async () => {
			const fixture = createService();
			const user = createUser({ host: 'remote.example' });
			const note = createNote();

			const result = await fixture.service.withdrawForMakePrivate(user, note, {
				deletedAt: new Date(),
				quiet: false,
			});

			expect(result).toBe(false);
			expect(fixture.globalEventService.publishNoteStream).not.toHaveBeenCalled();
			expect(fixture.searchService.unindexNote).not.toHaveBeenCalled();
		});

		test('すでにspecifiedのノートは非公開化しない', async () => {
			const fixture = createService();
			const note = createNote({ visibility: 'specified' });

			const result = await fixture.service.withdrawForMakePrivate(createUser(), note, {
				deletedAt: new Date(),
				quiet: false,
			});

			expect(result).toBe(false);
			expect(fixture.globalEventService.publishNoteStream).not.toHaveBeenCalled();
			expect(fixture.searchService.unindexNote).not.toHaveBeenCalled();
		});

		test('quietな非公開化ではstream eventと連合配送を抑止し、search unindexは実行する', async () => {
			const fixture = createService();
			const note = createNote();

			const result = await fixture.service.withdrawForMakePrivate(createUser(), note, {
				deletedAt: new Date(),
				quiet: true,
			});

			expect(result).toBe(true);
			expect(fixture.globalEventService.publishNoteStream).not.toHaveBeenCalled();
			expect(fixture.apRendererService.renderDelete).not.toHaveBeenCalled();
			expect(fixture.searchService.unindexNote).toHaveBeenCalledExactlyOnceWith(note);
		});
	});
});
