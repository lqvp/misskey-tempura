/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Brackets, In } from 'typeorm';
import { Inject, Injectable } from '@nestjs/common';
import type { NotesRepository, MutingsRepository, PollsRepository, PollVotesRepository } from '@/models/_.js';
import type { MiNote } from '@/models/Note.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { CacheService } from '@/core/CacheService.js';
import { IdService } from '@/core/IdService.js';
import { shouldHideNoteByTime } from '@/misc/should-hide-note-by-time.js';
import { DI } from '@/di-symbols.js';

export const meta = {
	tags: ['notes'],

	requireCredential: true,
	kind: 'read:account',

	res: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'object',
			optional: false, nullable: false,
			ref: 'Note',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		limit: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
		offset: { type: 'integer', minimum: 0, maximum: 1000, default: 0 },
		excludeChannels: { type: 'boolean', default: false },
	},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,

		@Inject(DI.pollsRepository)
		private pollsRepository: PollsRepository,

		@Inject(DI.pollVotesRepository)
		private pollVotesRepository: PollVotesRepository,

		@Inject(DI.mutingsRepository)
		private mutingsRepository: MutingsRepository,

		private noteEntityService: NoteEntityService,
		private cacheService: CacheService,
		private idService: IdService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const buildQuery = () => {
				const query = this.pollsRepository.createQueryBuilder('poll')
					.where('poll.userHost IS NULL')
					.andWhere('poll.userId != :meId', { meId: me.id })
					.andWhere('poll.noteVisibility = \'public\'')
					.andWhere(new Brackets(qb => {
						qb
							.where('poll.expiresAt IS NULL')
							.orWhere('poll.expiresAt > :now', { now: new Date() });
					}));

				//#region exclude arleady voted polls
				const votedQuery = this.pollVotesRepository.createQueryBuilder('vote')
					.select('vote.noteId')
					.where('vote.userId = :meId', { meId: me.id });

				query
					.andWhere(`poll.noteId NOT IN (${ votedQuery.getQuery() })`);

				query.setParameters(votedQuery.getParameters());
				//#endregion

				//#region mute
				const mutingQuery = this.mutingsRepository.createQueryBuilder('muting')
					.select('muting.muteeId')
					.where('muting.muterId = :muterId', { muterId: me.id });

				query
					.andWhere(`poll.userId NOT IN (${ mutingQuery.getQuery() })`);

				query.setParameters(mutingQuery.getParameters());
				//#endregion

				//#region exclude channels
				if (ps.excludeChannels) {
					query.andWhere('poll.channelId IS NULL');
				}
				//#endregion

				return query;
			};

			const fetchNotes = async (noteIds: string[]) => await this.notesRepository.find({
				where: {
					id: In(noteIds),
				},
				order: {
					id: 'DESC',
				},
			});

			const userProfile = await this.cacheService.userProfileCache.fetch(me.id);
			if ((userProfile.blockedInstances ?? []).length === 0) {
				const polls = await buildQuery()
					.orderBy('poll.noteId', 'DESC')
					.limit(ps.limit)
					.offset(ps.offset)
					.getMany();

				if (polls.length === 0) return [];

				return await this.noteEntityService.packMany(await fetchNotes(polls.map(poll => poll.noteId)), me, {
					detail: true,
				});
			}

			const blockedInstances = new Set(userProfile.blockedInstances ?? []);
			const hydrateReferenceChains = async (notes: MiNote[]): Promise<void> => {
				const notesById = new Map(notes.map(note => [note.id, note]));
				const processedRenoteChains = new Set<string>();
				let frontier = notes;

				while (frontier.length > 0) {
					const pending = frontier.filter(note => !processedRenoteChains.has(note.id));
					const missingIds = [...new Set(pending.flatMap(note =>
						[note.renoteId, note.replyId].filter((id): id is string => id != null && !notesById.has(id)),
					))];
					if (missingIds.length > 0) {
						const references = await this.notesRepository.find({
							where: {
								id: In(missingIds),
							},
						});
						for (const reference of references) notesById.set(reference.id, reference);
					}

					const next = new Map<string, MiNote>();
					for (const note of pending) {
						processedRenoteChains.add(note.id);
						if (note.replyId != null) {
							const reply = notesById.get(note.replyId);
							if (reply != null) note.reply = reply;
						}
						if (note.renoteId == null) continue;
						const renote = notesById.get(note.renoteId);
						if (renote == null) continue;
						note.renote = renote;
						if (!processedRenoteChains.has(renote.id)) next.set(renote.id, renote);
					}
					frontier = [...next.values()];
				}
			};

			const isExistingReferenceInstanceBlocked = (note: MiNote): boolean => {
				const seen = new Set<string>();
				const checkNote = (current: MiNote): boolean => {
					if (seen.has(current.id)) return false;
					seen.add(current.id);

					if (blockedInstances.has(current.userHost ?? '')) return true;
					if (current.reply != null && blockedInstances.has(current.reply.userHost ?? '')) return true;
					return current.renote != null && checkNote(current.renote);
				};
				return checkNote(note);
			};

			const results: MiNote[] = [];
			const batchSize = Math.max(ps.limit, 20);
			let rawOffset = 0;
			let visibleSeen = 0;
			// ブロック対象インスタンスを設定していると表示対象をアプリ側で読み飛ばすため、
			// 走査が終わらない入力(巨大な offset と大量の非表示)で表全体を舐めさせられないよう
			// 1 回の呼び出しで読む行数に上限を設ける。上限に達したらそこで打ち切る
			const MAX_SCANNED_ROWS = 2000;

			while (results.length < ps.limit && rawOffset < MAX_SCANNED_ROWS) {
				const polls = await buildQuery()
					.orderBy('poll.noteId', 'DESC')
					.limit(batchSize)
					.offset(rawOffset)
					.getMany();
				if (polls.length === 0) break;
				rawOffset += polls.length;

				const notes = await fetchNotes(polls.map(poll => poll.noteId));
				if (notes.length === 0) continue;

				await hydrateReferenceChains(notes);
				for (const note of notes) {
					if (isExistingReferenceInstanceBlocked(note)) continue;
					// 時限で非表示・フォロワー限定になるノートはおすすめに載せない
					// (非公開化したアンケートが作者ごと見え続けるのを防ぐ)
					const noteCreatedAt = this.idService.parse(note.id).date.toISOString();
					const noteAuthor = await this.cacheService.findUserById(note.userId);
					if (shouldHideNoteByTime(noteAuthor.makeNotesHiddenBefore, noteCreatedAt)) continue;
					if ((note.visibility === 'public' || note.visibility === 'public_non_ltl' || note.visibility === 'home') &&
						shouldHideNoteByTime(noteAuthor.makeNotesFollowersOnlyBefore, noteCreatedAt)) continue;
					if (visibleSeen < ps.offset) {
						visibleSeen++;
						continue;
					}
					results.push(note);
					if (results.length >= ps.limit) break;
				}
			}

			return await this.noteEntityService.packMany(results, me, {
				detail: true,
			});
		});
	}
}
