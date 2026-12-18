/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import ms from 'ms';
import { DI } from '@/di-symbols.js';
import type { MiMeta, MiNote, NotesRepository } from '@/models/_.js';
import type { Packed } from '@/misc/json-schema.js';
import { MiNoteReaction } from '@/models/NoteReaction.js';
import { IdService } from '@/core/IdService.js';
import { QueryService } from '@/core/QueryService.js';
import { ReactionsBufferingService } from '@/core/ReactionsBufferingService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { shouldHideNoteByTime } from '@/misc/should-hide-note-by-time.js';
import { Endpoint } from '@/server/api/endpoint-base.js';

const integerSchema = {
	type: 'integer',
	optional: false,
	nullable: false,
} as const;

const rankingSchema = {
	type: 'object',
	optional: false,
	nullable: false,
	properties: {
		name: { type: 'string', optional: false, nullable: false },
		count: integerSchema,
	},
} as const;

const noteSchema = {
	type: 'object',
	optional: false,
	nullable: true,
	ref: 'Note',
} as const;

export const meta = {
	tags: ['account'],
	requireCredential: true,
	kind: 'read:account',
	limit: {
		duration: ms('1hour'),
		max: 30,
	},
	description: 'Get a shareable summary of the authenticated user\'s activity in the current calendar year.',

	res: {
		type: 'object',
		optional: false,
		nullable: false,
		properties: {
			available: { type: 'boolean', optional: false, nullable: false },
			asOf: { type: 'string', format: 'date-time', optional: false, nullable: false },
			stats: {
				type: 'object',
				optional: false,
				nullable: true,
				properties: {
					notesCount: integerSchema,
					activeDays: integerSchema,
					longestStreak: integerSchema,
					months: {
						type: 'array',
						optional: false,
						nullable: false,
						items: integerSchema,
					},
					tag: {
						...rankingSchema,
						nullable: true,
					},
					reactions: {
						type: 'array',
						optional: false,
						nullable: false,
						items: rankingSchema,
					},
					mostRenoted: noteSchema,
					mostReacted: noteSchema,
				},
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		statusOnly: { type: 'boolean', default: false },
		includeFollowers: { type: 'boolean', default: false },
	},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.meta)
		private serverSettings: MiMeta,

		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,

		private idService: IdService,
		private queryService: QueryService,
		private reactionsBufferingService: ReactionsBufferingService,
		private noteEntityService: NoteEntityService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const now = new Date();
			const asOf = now.toISOString();
			const available = now.getUTCMonth() === 11 && now.getUTCDate() >= 10;

			if (!available || ps.statusOnly) {
				return { available, asOf, stats: null };
			}

			const yearStart = Date.UTC(now.getUTCFullYear(), 0, 1);
			const lowerId = this.idService.genMinimum(yearStart);
			const upperId = this.idService.genMinimum(now.getTime() + 1);
			const yearCondition = (alias: string) => `${alias}.id >= :recapLowerId AND ${alias}.id < :recapUpperId`;
			const yearParams = { recapLowerId: lowerId, recapUpperId: upperId };

			const shareableNotes = () => this.notesRepository.createQueryBuilder('note')
				.innerJoin('note.user', 'user')
				.leftJoin('note.channel', 'channel')
				.where('user.isSuspended = FALSE')
				.andWhere(`jsonb_typeof(note."deliveryTargets"->'hosts') IS DISTINCT FROM 'array'`)
				.andWhere('(note.channelId IS NULL OR (channel.isSensitive = FALSE AND channel.allowRenoteToExternal = TRUE))');

			const ownNotes = await shareableNotes()
				.andWhere('note.userId = :userId', { userId: me.id })
				.andWhere(yearCondition('note'), yearParams)
				.andWhere("note.visibility IN ('public', 'public_non_ltl', 'home', 'followers')")
				.andWhere('(note.renoteId IS NULL OR note.text IS NOT NULL OR note.cw IS NOT NULL OR note.replyId IS NOT NULL OR note.hasPoll OR cardinality(note.fileIds) > 0)')
				.orderBy('note.id', 'ASC')
				.getMany();

			const countableNotes = ownNotes.filter(note => {
				const createdAt = this.idService.parse(note.id).date;
				return !shouldHideNoteByTime(me.makeNotesHiddenBefore, createdAt);
			});

			const months = Array<number>(12).fill(0);
			const activeDayNumbers = new Set<number>();
			for (const note of countableNotes) {
				const createdAt = this.idService.parse(note.id).date;
				months[createdAt.getUTCMonth()]++;
				activeDayNumbers.add(Math.floor(createdAt.getTime() / 86400000));
			}

			let longestStreak = 0;
			let currentStreak = 0;
			let previousDay = Number.NaN;
			for (const day of [...activeDayNumbers].sort((a, b) => a - b)) {
				currentStreak = day === previousDay + 1 ? currentStreak + 1 : 1;
				longestStreak = Math.max(longestStreak, currentStreak);
				previousDay = day;
			}

			const isPubliclyShareable = (note: MiNote) => {
				if (!['public', 'public_non_ltl', 'home'].includes(note.visibility) || note.localOnly) return false;
				const createdAt = this.idService.parse(note.id).date;
				return !shouldHideNoteByTime(me.makeNotesFollowersOnlyBefore, createdAt);
			};
			const highlightNotes = countableNotes.filter(note => ps.includeFollowers || isPubliclyShareable(note));

			const tagCounts = new Map<string, number>();
			for (const note of highlightNotes) {
				for (const name of new Set(note.tags)) {
					tagCounts.set(name, (tagCounts.get(name) ?? 0) + 1);
				}
			}
			const tag = [...tagCounts.entries()]
				.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
				.map(([name, count]) => ({ name, count }))[0] ?? null;

			const noteReactions = this.serverSettings.enableReactionsBuffering
				? await this.reactionsBufferingService.getMany(highlightNotes.map(note => note.id))
				: null;
			const mergedReactionCount = (note: MiNote) => {
				const merged = this.reactionsBufferingService.mergeReactions(note.reactions, noteReactions?.get(note.id)?.deltas ?? {});
				return Object.values(merged).reduce((sum, count) => sum + Math.max(0, count), 0);
			};

			const pickBest = (notes: MiNote[], score: (note: MiNote) => number) => notes.reduce<MiNote | null>((best, note) => {
				if (score(note) <= 0) return best;
				if (best == null) return note;
				const scoreDiff = score(note) - score(best);
				if (scoreDiff > 0 || (scoreDiff === 0 && note.id > best.id)) return note;
				return best;
			}, null);
			const mostRenotedCandidate = pickBest(highlightNotes, note => note.renoteCount);
			const reactionScores = new Map(highlightNotes.map(note => [note.id, mergedReactionCount(note)]));
			const mostReactedCandidate = pickBest(highlightNotes, note => reactionScores.get(note.id) ?? 0);

			const canEmbedNestedNote = async (packed: Packed<'Note'>) => {
				if (packed.isHidden) return false;
				if (packed.visibility === 'specified') return false;
				if (shouldHideNoteByTime(packed.user.makeNotesHiddenBefore, packed.createdAt)) return false;
				if (packed.channel != null && (packed.channel.isSensitive || !packed.channel.allowRenoteToExternal)) return false;

				if (packed.userId === me.id && ps.includeFollowers) return true;
				if (!['public', 'home'].includes(packed.visibility) || packed.localOnly) return false;

				// 画像は公開共有される前提なので、引用元は未ログイン閲覧と同じ条件まで落とす
				return !(await this.noteEntityService.shouldHideNote(packed, null));
			};

			const sanitizePackedNote = async (packed: Packed<'Note'>, seen = new Set<Packed<'Note'>>()) => {
				if (seen.has(packed)) return;
				seen.add(packed);

				packed.myReaction = undefined;
				packed.myReactions = undefined;
				packed.deliveryTargets = undefined;
				packed.deleteAt = undefined;
				packed.reply = undefined;
				if (packed.poll) {
					packed.poll.choices = packed.poll.choices.map(choice => ({ ...choice, isVoted: false }));
				}

				if (packed.renote) {
					const embedded = packed.renote;
					await sanitizePackedNote(embedded, seen);
					embedded.renote = null;
					if (!(await canEmbedNestedNote(embedded))) {
						packed.renote = null;
					}
				}
			};

			const packHighlight = async (candidate: MiNote | null) => {
				if (candidate == null) return null;
				const packed = await this.noteEntityService.pack(candidate, me, { detail: true });
				if (packed.isHidden) return null;
				await sanitizePackedNote(packed);
				return packed;
			};

			const reactionQuery = shareableNotes()
				.innerJoin(MiNoteReaction, 'reaction', 'reaction.noteId = note.id')
				.leftJoin('note.reply', 'reply')
				.leftJoin('reply.user', 'replyUser')
				.leftJoin('note.renote', 'renote')
				.leftJoin('renote.user', 'renoteUser')
				.select('reaction.reaction', 'reaction_name')
				.addSelect('reaction.id', 'reaction_id')
				.addSelect('note.id', 'note_id')
				.addSelect('user.makeNotesHiddenBefore', 'hidden_before')
				.addSelect('user.makeNotesFollowersOnlyBefore', 'followers_only_before')
				.andWhere('reaction.userId = :reactionUserId', { reactionUserId: me.id })
				.andWhere(yearCondition('reaction'), yearParams)
				.andWhere("note.visibility IN ('public', 'public_non_ltl', 'home')")
				.andWhere('note.localOnly = FALSE');
			this.queryService.generateBlockedUserQueryForNotes(reactionQuery, me);
			this.queryService.generateBlockedHostQueryForNote(reactionQuery);
			this.queryService.generateSuspendedUserQueryForNote(reactionQuery);
			const reactionRows = await reactionQuery.getRawMany<{
				reaction_name: string;
				reaction_id: string;
				note_id: string;
				hidden_before: number | null;
				followers_only_before: number | null;
			}>();

			const reactionCounts = new Map<string, number>();
			for (const row of reactionRows) {
				const createdAt = this.idService.parse(row.note_id).date;
				if (shouldHideNoteByTime(row.hidden_before, createdAt)) continue;
				if (shouldHideNoteByTime(row.followers_only_before, createdAt)) continue;
				reactionCounts.set(row.reaction_name, (reactionCounts.get(row.reaction_name) ?? 0) + 1);
			}
			const reactions = [...reactionCounts.entries()]
				.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
				.slice(0, 5)
				.map(([name, count]) => ({ name, count }));

			return {
				available,
				asOf,
				stats: {
					notesCount: countableNotes.length,
					activeDays: activeDayNumbers.size,
					longestStreak,
					months,
					tag,
					reactions,
					mostRenoted: await packHighlight(mostRenotedCandidate),
					mostReacted: await packHighlight(mostReactedCandidate),
				},
			};
		});
	}
}
