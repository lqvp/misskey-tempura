/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { Test, type TestingModule } from '@nestjs/testing';
import { GlobalModule } from '@/GlobalModule.js';
import { CoreModule } from '@/core/CoreModule.js';
import { QueryService } from '@/core/QueryService.js';
import { IdService } from '@/core/IdService.js';
import { DI } from '@/di-symbols.js';
import {
	type BlockingsRepository,
	type MutingsRepository,
	type NotesRepository,
	type UserProfilesRepository,
	type UsersRepository,
	type MiNote,
	type MiUser,
} from '@/models/_.js';

describe('QueryService', () => {
	type TestContext = {
		app: TestingModule;
		queryService: QueryService;
		idService: IdService;
		mutingsRepository: MutingsRepository;
		blockingsRepository: BlockingsRepository;
		usersRepository: UsersRepository;
		userProfilesRepository: UserProfilesRepository;
		notesRepository: NotesRepository;
	};

	let ctx: TestContext;

	async function cleanupContext() {
		await ctx.notesRepository.createQueryBuilder().delete().execute();
		await ctx.mutingsRepository.createQueryBuilder().delete().execute();
		await ctx.blockingsRepository.createQueryBuilder().delete().execute();
		await ctx.userProfilesRepository.createQueryBuilder().delete().execute();
		await ctx.usersRepository.createQueryBuilder().delete().execute();
	}

	async function createUser(data: Partial<MiUser> = {}) {
		const id = ctx.idService.gen();
		const username = data.username ?? `user_${id}`;
		const user = await ctx.usersRepository
			.insert({
				id,
				username,
				usernameLower: data.usernameLower ?? username.toLowerCase(),
				...data,
			})
			.then(x => ctx.usersRepository.findOneByOrFail(x.identifiers[0]));

		await ctx.userProfilesRepository.insert({ userId: id });
		return user;
	}

	async function createNote(user: MiUser, data: Partial<MiNote> = {}) {
		const id = ctx.idService.gen();
		return await ctx.notesRepository
			.insert({
				id,
				text: 'hello',
				userId: user.id,
				userHost: user.host,
				visibility: 'public',
				tags: [],
				...data,
			})
			.then(x => ctx.notesRepository.findOneByOrFail(x.identifiers[0]));
	}

	async function createMuting(muter: MiUser, mutee: MiUser) {
		await ctx.mutingsRepository.insert({
			id: ctx.idService.gen(),
			muterId: muter.id,
			muteeId: mutee.id,
		});
	}

	async function createBlocking(blocker: MiUser, blockee: MiUser) {
		await ctx.blockingsRepository.insert({
			id: ctx.idService.gen(),
			blockerId: blocker.id,
			blockeeId: blockee.id,
		});
	}

	function createFilteredNotesQuery(me: MiUser, options: { excludeUserFromMute?: MiUser['id'] } = {}) {
		const query = ctx.notesRepository.createQueryBuilder('note')
			.innerJoinAndSelect('note.user', 'user')
			.leftJoinAndSelect('note.reply', 'reply')
			.leftJoinAndSelect('note.renote', 'renote')
			.leftJoinAndSelect('reply.user', 'replyUser')
			.leftJoinAndSelect('renote.user', 'renoteUser');

		ctx.queryService.generateBaseNoteFilteringQuery(query, me, options);
		return query;
	}

	async function fetchFilteredNotes(me: MiUser, options: { excludeUserFromMute?: MiUser['id'] } = {}) {
		return await createFilteredNotesQuery(me, options).getMany();
	}

	beforeAll(async () => {
		const app = await Test.createTestingModule({
			imports: [GlobalModule, CoreModule],
		}).compile();
		app.enableShutdownHooks();

		ctx = {
			app,
			queryService: app.get(QueryService),
			idService: app.get(IdService),
			mutingsRepository: app.get(DI.mutingsRepository),
			blockingsRepository: app.get(DI.blockingsRepository),
			usersRepository: app.get(DI.usersRepository),
			userProfilesRepository: app.get(DI.userProfilesRepository),
			notesRepository: app.get(DI.notesRepository),
		};
	});

	afterAll(async () => {
		await ctx.app.close();
	});

	afterEach(async () => {
		await cleanupContext();
	});

	test('keeps notes with null reply/renote relations when mute and block sets are empty', async () => {
		const me = await createUser({ username: 'me' });
		const author = await createUser({ username: 'author' });
		const note = await createNote(author);

		const result = await fetchFilteredNotes(me);

		expect(result.map(x => x.id)).toEqual([note.id]);
	});

	test('deduplicates mute, block, and instance-filter subqueries in the generated SQL', async () => {
		const me = await createUser({ username: 'me' });
		const sql = createFilteredNotesQuery(me).getQuery();

		expect(sql.match(/FROM "muting"/g)).toHaveLength(1);
		expect(sql.match(/FROM "blocking"/g)).toHaveLength(1);
		expect(sql.match(/FROM "user_profile"/g)).toHaveLength(1);
	});

	test('filters muted authors unless explicitly excluded from mute filtering', async () => {
		const me = await createUser({ username: 'me' });
		const muted = await createUser({ username: 'muted' });
		const other = await createUser({ username: 'other' });
		const mutedNote = await createNote(muted);
		const otherNote = await createNote(other);
		await createMuting(me, muted);

		expect((await fetchFilteredNotes(me)).map(x => x.id)).toEqual([otherNote.id]);
		expect((await fetchFilteredNotes(me, { excludeUserFromMute: muted.id })).map(x => x.id).sort()).toEqual([mutedNote.id, otherNote.id].sort());
	});

	test('filters notes whose reply target author is muted', async () => {
		const me = await createUser({ username: 'me' });
		const muted = await createUser({ username: 'muted' });
		const other = await createUser({ username: 'other' });
		const target = await createNote(muted);
		const reply = await createNote(other, {
			replyId: target.id,
			replyUserId: target.userId,
			replyUserHost: target.userHost,
		});
		const plain = await createNote(other);
		await createMuting(me, muted);

		const result = await fetchFilteredNotes(me);

		expect(result.map(x => x.id)).toEqual([plain.id]);
		expect(result.some(x => x.id === reply.id)).toBe(false);
	});

	test('filters notes whose renoted note author is muted', async () => {
		const me = await createUser({ username: 'me' });
		const muted = await createUser({ username: 'muted' });
		const other = await createUser({ username: 'other' });
		const renoted = await createNote(muted);
		const renote = await createNote(other, {
			renoteId: renoted.id,
			renoteUserId: renoted.userId,
			renoteUserHost: renoted.userHost,
		});
		const plain = await createNote(other);
		await createMuting(me, muted);

		const result = await fetchFilteredNotes(me);

		expect(result.map(x => x.id)).toEqual([plain.id]);
		expect(result.some(x => x.id === renote.id)).toBe(false);
	});

	test('filters users who block me but not users I block', async () => {
		const me = await createUser({ username: 'me' });
		const blocker = await createUser({ username: 'blocker' });
		const blockedByMe = await createUser({ username: 'blockedByMe' });
		await createNote(blocker);
		const blockedByMeNote = await createNote(blockedByMe);
		await createBlocking(blocker, me);
		await createBlocking(me, blockedByMe);

		const result = await fetchFilteredNotes(me);

		expect(result.map(x => x.id)).toEqual([blockedByMeNote.id]);
	});

	test('preserves null-host behavior when the viewer profile is missing', async () => {
		const me = await createUser({ username: 'me' });
		const local = await createUser({ username: 'local', host: null });
		const remote = await createUser({ username: 'remote', host: 'remote.example' });
		const localNote = await createNote(local);
		await createNote(remote);
		await ctx.userProfilesRepository.delete({ userId: me.id });

		const result = await fetchFilteredNotes(me);

		expect(result.map(x => x.id)).toEqual([localNote.id]);
	});

	test('filters authors and renoted authors from muted or blocked instances', async () => {
		const me = await createUser({ username: 'me' });
		const mutedInstanceUser = await createUser({ username: 'mutedInstanceUser', host: 'muted.example' });
		const blockedInstanceUser = await createUser({ username: 'blockedInstanceUser', host: 'blocked.example' });
		const local = await createUser({ username: 'local', host: null });
		await createNote(mutedInstanceUser);
		const blockedInstanceNote = await createNote(blockedInstanceUser);
		await createNote(local, {
			renoteId: blockedInstanceNote.id,
			renoteUserId: blockedInstanceNote.userId,
			renoteUserHost: blockedInstanceNote.userHost,
		});
		const plain = await createNote(local);
		await ctx.userProfilesRepository.update({ userId: me.id }, {
			mutedInstances: ['muted.example'],
			blockedInstances: ['blocked.example'],
		});

		const result = await fetchFilteredNotes(me);

		expect(result.map(x => x.id)).toEqual([plain.id]);
	});
});
