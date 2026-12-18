/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import ms from 'ms';
import { DI } from '@/di-symbols.js';
import type { MiNote, NotesRepository } from '@/models/_.js';
import type { Packed } from '@/misc/json-schema.js';
import { MiNoteReaction } from '@/models/NoteReaction.js';
import { IdService } from '@/core/IdService.js';
import { QueryService } from '@/core/QueryService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { ReactionsBufferingService } from '@/core/ReactionsBufferingService.js';
import { normalizeDeliveryTargets } from '@/misc/delivery-targets.js';
import type { DeliveryTargets } from '@/misc/delivery-targets.js';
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
	secure: true,
	requireCredential: true,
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
		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,

		private idService: IdService,
		private queryService: QueryService,
		private noteEntityService: NoteEntityService,
		private reactionsBufferingService: ReactionsBufferingService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const now = new Date();
			const nowTime = now.getTime();
			const asOf = now.toISOString();
			const available = now.getUTCMonth() === 11 && now.getUTCDate() >= 10;

			if (!available || ps.statusOnly) {
				return { available, asOf, stats: null };
			}

			const yearStart = Date.UTC(now.getUTCFullYear(), 0, 1);
			const upperTime = this.idService.isSecondPrecision()
				? Math.floor(nowTime / 1000) * 1000 + 1000
				: nowTime + 1;
			const lowerId = this.idService.genMinimum(yearStart);
			const upperId = this.idService.genMinimum(upperTime);
			const yearCondition = (alias: string) => `${alias}.id >= :recapLowerId AND ${alias}.id < :recapUpperId`;
			const yearParams = { recapLowerId: lowerId, recapUpperId: upperId };

			const alignMinimumVisibleTime = (time: number) => {
				const clamped = Math.max(0, time);
				return this.idService.isSecondPrecision() ? Math.ceil(clamped / 1000) * 1000 : clamped;
			};
			const minimumVisibleTime = (value: number | null | undefined) => {
				if (value == null) return null;
				// shouldHideNoteByTime と同じく、境界ちょうどの投稿は隠す。正値は絶対秒、負値は相対秒。
				const minimum = value <= 0 ? nowTime + value * 1000 + 1 : value * 1000 + 1;
				return alignMinimumVisibleTime(minimum);
			};
			const countableStart = Math.max(yearStart, minimumVisibleTime(me.makeNotesHiddenBefore) ?? 0);
			const publicStart = Math.max(yearStart, minimumVisibleTime(me.makeNotesFollowersOnlyBefore) ?? 0);
			const countableLowerId = this.idService.genMinimum(countableStart);
			const publicLowerId = this.idService.genMinimum(publicStart);

			const shareableNotes = () => this.notesRepository.createQueryBuilder('note')
				.innerJoin('note.user', 'user')
				.leftJoin('note.channel', 'channel')
				.where('user.isSuspended = FALSE')
				.andWhere(`jsonb_typeof(note."deliveryTargets"->'hosts') IS DISTINCT FROM 'array'`)
				.andWhere('(note.channelId IS NULL OR (channel.isSensitive = FALSE AND channel.allowRenoteToExternal = TRUE))');

			const countableNotesQuery = () => shareableNotes()
				.andWhere('note.userId = :userId', { userId: me.id })
				.andWhere(yearCondition('note'), { ...yearParams, recapLowerId: countableLowerId })
				.andWhere("note.visibility IN ('public', 'public_non_ltl', 'home', 'followers')")
				.andWhere('(note.renoteId IS NULL OR note.text IS NOT NULL OR note.cw IS NOT NULL OR note.replyId IS NOT NULL OR note.hasPoll OR cardinality(note.fileIds) > 0)');

			const highlightNotesQuery = () => {
				const query = countableNotesQuery();
				if (!ps.includeFollowers) {
					query.andWhere("note.visibility IN ('public', 'public_non_ltl', 'home')")
						.andWhere('note.localOnly = FALSE')
						.andWhere('note.id >= :recapPublicLowerId', { recapPublicLowerId: publicLowerId });
				}
				return query;
			};

			const nextYearStart = Date.UTC(now.getUTCFullYear() + 1, 0, 1);
			const dayStartTimes: number[] = [];
			for (let time = yearStart; time < nextYearStart; time += 86400000) {
				dayStartTimes.push(time);
			}
			const dayCases = dayStartTimes.map((start, index) => {
				const end = index + 1 < dayStartTimes.length ? dayStartTimes[index + 1] : nextYearStart;
				return `WHEN note.id >= '${this.idService.genMinimum(start)}' AND note.id < '${this.idService.genMinimum(end)}' THEN ${index}`;
			}).join(' ');
			const dayCase = `CASE ${dayCases} END`;
			const dayRows = await countableNotesQuery()
				.select(dayCase, 'dayIndex')
				.addSelect('COUNT(note.id)', 'count')
				.groupBy(dayCase)
				.getRawMany<{ dayIndex: number | string | null; count: number | string }>();

			const dayCounts = Array<number>(dayStartTimes.length).fill(0);
			for (const row of dayRows) {
				if (row.dayIndex == null) continue;
				dayCounts[Number(row.dayIndex)] = Number(row.count);
			}

			const months = Array<number>(12).fill(0);
			let notesCount = 0;
			let longestStreak = 0;
			let currentStreak = 0;
			for (const [index, count] of dayCounts.entries()) {
				notesCount += count;
				months[new Date(dayStartTimes[index]).getUTCMonth()] += count;
				currentStreak = count > 0 ? currentStreak + 1 : 0;
				longestStreak = Math.max(longestStreak, currentStreak);
			}
			const activeDays = dayCounts.filter(count => count > 0).length;

			const [tagSourceSql, tagSourceParams] = highlightNotesQuery()
				.select(['note.id', 'note.tags'])
				.getQueryAndParameters();
			const tagRows = await this.notesRepository.query(`
				SELECT tag.name, COUNT(DISTINCT recap_note.note_id)::int AS count
				FROM (${tagSourceSql}) AS recap_note
				CROSS JOIN LATERAL unnest(recap_note.note_tags) AS tag(name)
				GROUP BY tag.name
				ORDER BY count DESC, tag.name ASC
				LIMIT 1
			`, tagSourceParams) as { name: string; count: number | string }[];
			const tag = tagRows[0] == null ? null : { name: tagRows[0].name, count: Number(tagRows[0].count) };

			const mostRenotedCandidate = await highlightNotesQuery()
				.andWhere('note.renoteCount > 0')
				.orderBy('note.renoteCount', 'DESC')
				.addOrderBy('note.id', 'DESC')
				.limit(1)
				.getOne();

			const [reactionScoreSourceSql, reactionScoreSourceParams] = highlightNotesQuery()
				.select('note.id')
				.getQueryAndParameters();
			const reactionScoreRows = await this.notesRepository.query(`
				SELECT recap_note.note_id AS id, COUNT(reaction.id)::int AS count
				FROM (${reactionScoreSourceSql}) AS recap_note
				INNER JOIN note_reaction reaction ON reaction."noteId" = recap_note.note_id
				GROUP BY recap_note.note_id
				ORDER BY count DESC, recap_note.note_id DESC
				LIMIT 1
			`, reactionScoreSourceParams) as { id: string; count: number | string }[];
			const mostReactedCandidate = reactionScoreRows[0] == null
				? null
				: await this.notesRepository.findOneBy({ id: reactionScoreRows[0].id });
			const mostReactedReactions = mostReactedCandidate == null ? null : await this.notesRepository.query(`
				SELECT reaction, COUNT(*)::int AS count
				FROM note_reaction
				WHERE "noteId" = $1
				GROUP BY reaction
			`, [mostReactedCandidate.id]) as { reaction: string; count: number | string }[];

			const canEmbedNestedNote = async (packed: Packed<'Note'>) => {
				if (packed.isHidden) return false;
				if (packed.visibility === 'specified') return false;
				if (normalizeDeliveryTargets(packed.deliveryTargets as DeliveryTargets | null | undefined) != null) return false;
				if (shouldHideNoteByTime(packed.user.makeNotesHiddenBefore, packed.createdAt)) return false;
				if (packed.channel != null && (packed.channel.isSensitive || !packed.channel.allowRenoteToExternal)) return false;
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
					const canEmbed = await canEmbedNestedNote(embedded);
					await sanitizePackedNote(embedded, seen);
					embedded.renote = null;
					if (!canEmbed) {
						packed.renote = null;
					}
				}
			};

			const packHighlight = async (candidate: MiNote | null, reactionOverride?: { reactions: Record<string, number> }) => {
				if (candidate == null) return null;
				if (reactionOverride == null) {
					const packed = await this.noteEntityService.pack(candidate, me, { detail: true });
					if (packed.isHidden) return null;
					await sanitizePackedNote(packed);
					return packed;
				}

				const source = {
					...candidate,
					reactions: reactionOverride.reactions,
				} as MiNote;
				const bufferedReactions = new Map<MiNote['id'], { deltas: Record<string, number>; pairs: ([string, string])[] }>();
				bufferedReactions.set(candidate.id, { deltas: {}, pairs: [] });
				for (const noteId of new Set([candidate.replyId, candidate.renoteId].filter((id): id is string => id != null))) {
					bufferedReactions.set(noteId, await this.reactionsBufferingService.get(noteId));
				}
				const packed = await this.noteEntityService.pack(source, me, {
					detail: true,
					_hint_: { bufferedReactions },
				});
				if (packed.isHidden) return null;
				await sanitizePackedNote(packed);
				return packed;
			};

			const reactionBaseQuery = () => {
				const query = shareableNotes()
					.innerJoin(MiNoteReaction, 'reaction', 'reaction.noteId = note.id')
					.leftJoin('note.reply', 'reply')
					.leftJoin('reply.user', 'replyUser')
					.leftJoin('note.renote', 'renote')
					.leftJoin('renote.user', 'renoteUser')
					.andWhere('reaction.userId = :reactionUserId', { reactionUserId: me.id })
					.andWhere(yearCondition('reaction'), yearParams)
					.andWhere("note.visibility IN ('public', 'public_non_ltl', 'home')")
					.andWhere('note.localOnly = FALSE');
				this.queryService.generateBlockedUserQueryForNotes(query, me);
				this.queryService.generateBlockedHostQueryForNote(query);
				this.queryService.generateSuspendedUserQueryForNote(query);
				return query;
			};

			const reactionPrivacyPairs = await reactionBaseQuery()
				.select('user.makeNotesHiddenBefore', 'hiddenBefore')
				.addSelect('user.makeNotesFollowersOnlyBefore', 'followersOnlyBefore')
				.groupBy('user.makeNotesHiddenBefore')
				.addGroupBy('user.makeNotesFollowersOnlyBefore')
				.getRawMany<{ hiddenBefore: number | null; followersOnlyBefore: number | null }>();

			const reactionVisibilityParams: Record<string, number | string> = {};
			const reactionVisibilityClauses = reactionPrivacyPairs.map((pair, index) => {
				const conditions: string[] = [];
				if (pair.hiddenBefore == null) {
					conditions.push('"user"."makeNotesHiddenBefore" IS NULL');
				} else {
					reactionVisibilityParams[`recapHiddenBefore${index}`] = pair.hiddenBefore;
					conditions.push(`"user"."makeNotesHiddenBefore" = :recapHiddenBefore${index}`);
				}
				if (pair.followersOnlyBefore == null) {
					conditions.push('"user"."makeNotesFollowersOnlyBefore" IS NULL');
				} else {
					reactionVisibilityParams[`recapFollowersOnlyBefore${index}`] = pair.followersOnlyBefore;
					conditions.push(`"user"."makeNotesFollowersOnlyBefore" = :recapFollowersOnlyBefore${index}`);
				}

				const visibleAfter = [
					minimumVisibleTime(pair.hiddenBefore),
					minimumVisibleTime(pair.followersOnlyBefore),
				].reduce<number | null>((latest, value) => value == null ? latest : Math.max(latest ?? 0, value), null);
				if (visibleAfter != null) {
					reactionVisibilityParams[`recapReactionVisibleLower${index}`] = this.idService.genMinimum(visibleAfter);
					conditions.push(`"note"."id" >= :recapReactionVisibleLower${index}`);
				}
				return `(${conditions.join(' AND ')})`;
			});

			const reactionRows = reactionVisibilityClauses.length === 0 ? [] : await reactionBaseQuery()
				.andWhere(`(${reactionVisibilityClauses.join(' OR ')})`, reactionVisibilityParams)
				.select('reaction.reaction', 'name')
				.addSelect('COUNT(reaction.id)', 'count')
				.groupBy('reaction.reaction')
				.orderBy('COUNT(reaction.id)', 'DESC')
				.addOrderBy('reaction.reaction', 'ASC')
				.limit(5)
				.getRawMany<{ name: string; count: number | string }>();
			const reactions = reactionRows.map(row => ({ name: row.name, count: Number(row.count) }));
			const mostReactedOverride = mostReactedCandidate == null || mostReactedReactions == null ? undefined : {
				reactions: Object.fromEntries(mostReactedReactions.map(row => [row.reaction, Number(row.count)])),
			};

			return {
				available,
				asOf,
				stats: {
					notesCount,
					activeDays,
					longestStreak,
					months,
					tag,
					reactions,
					mostRenoted: await packHighlight(mostRenotedCandidate),
					mostReacted: await packHighlight(mostReactedCandidate, mostReactedOverride),
				},
			};
		});
	}
}
