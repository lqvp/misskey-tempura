/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import type { MiMeta, MiNote, NotesRepository, ClipsRepository, ClipNotesRepository } from '@/models/_.js';
import { QueryService } from '@/core/QueryService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { IdService } from '@/core/IdService.js';
import { DI } from '@/di-symbols.js';
import { sqlLikeEscape } from '@/misc/sql-like-escape.js';
import { TIMELINE_SCAN_BUDGET, resolveGeneratedDateWindow, resolveInclusiveDateWindow, scanIdOrderedWindow } from '@/misc/timeline-cursor.js';
import { AnonymousNoteVisibilityService } from '@/core/AnonymousNoteVisibilityService.js';
import { ApiError } from '../../error.js';

export const meta = {
	tags: ['account', 'notes', 'clips'],

	requireCredential: false,

	kind: 'read:account',

	errors: {
		noSuchClip: {
			message: 'No such clip.',
			code: 'NO_SUCH_CLIP',
			id: '1d7645e6-2b6d-4635-b0fe-fe22b0e72e00',
		},
	},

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
		clipId: { type: 'string', format: 'misskey:id' },
		limit: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
		sinceId: { type: 'string', format: 'misskey:id' },
		untilId: { type: 'string', format: 'misskey:id' },
		sinceDate: { type: 'integer' },
		untilDate: { type: 'integer' },
		search: { type: 'string', minLength: 1, maxLength: 100, nullable: true },
	},
	required: ['clipId'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.clipsRepository)
		private clipsRepository: ClipsRepository,

		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,

		@Inject(DI.clipNotesRepository)
		private clipNotesRepository: ClipNotesRepository,

		@Inject(DI.meta)
		private serverSettings: MiMeta,

		private noteEntityService: NoteEntityService,
		private queryService: QueryService,
		private idService: IdService,
		private anonymousNoteVisibilityService: AnonymousNoteVisibilityService,
	) {
		super(meta, paramDef, async (ps, me) => {
			if (me == null && !this.serverSettings.allowAnonymousClipsNotes) {
				throw new ApiError(meta.errors.noSuchClip);
			}

			// 訪問者への公開範囲が 'none' の間は匿名にクリップを返さない(users/show と同じ訪問者ポリシーの扱い)
			if (me == null && this.serverSettings.ugcVisibilityForVisitor === 'none') {
				throw new ApiError(meta.errors.noSuchClip);
			}

			const clip = await this.clipsRepository.findOneBy({
				id: ps.clipId,
			});

			if (clip == null) {
				throw new ApiError(meta.errors.noSuchClip);
			}

			if (!clip.isPublic && (me == null || (clip.userId !== me.id))) {
				throw new ApiError(meta.errors.noSuchClip);
			}

			const searchWords = ps.search?.trim().split(' ').filter(word => word.length > 0) ?? [];
			const hasSearchTerms = ps.search != null && searchWords.length > 0;
			const contentStableSql = me == null
				? '("user"."makeNotesHiddenBefore" IS NULL AND "user"."makeNotesFollowersOnlyBefore" IS NULL AND "user"."requireSigninToViewContents" = FALSE AND note."localOnly" = FALSE)'
				: '(note."userId" = :meId OR ("user"."makeNotesHiddenBefore" IS NULL AND "user"."makeNotesFollowersOnlyBefore" IS NULL))';
			const isContentStable = (note: MiNote): boolean => {
				if (me != null && note.userId === me.id) return true;
				if (note.user == null) return false;
				if (note.user.makeNotesHiddenBefore != null || note.user.makeNotesFollowersOnlyBefore != null) return false;
				if (me == null && (note.user.requireSigninToViewContents || note.localOnly)) return false;
				return true;
			};

			const buildQuery = (sinceId: string | undefined, untilId: string | undefined, limit: number, sinceDate?: number | null, untilDate?: number | null) => {
				const query = this.queryService.makePaginationQuery(this.notesRepository.createQueryBuilder('note'), sinceId, untilId, sinceDate, untilDate)
					.innerJoin(this.clipNotesRepository.metadata.targetName, 'clipNote', 'clipNote.noteId = note.id')
					.innerJoinAndSelect('note.user', 'user')
					.leftJoinAndSelect('note.reply', 'reply')
					.leftJoinAndSelect('note.renote', 'renote')
					.leftJoinAndSelect('reply.user', 'replyUser')
					.leftJoinAndSelect('renote.user', 'renoteUser')
					.andWhere('clipNote.clipId = :clipId', { clipId: clip.id });

				this.queryService.generateVisibilityQuery(query, me);
				this.queryService.generateBlockedHostQueryForNote(query);
				// this.queryService.generateSuspendedUserQueryForNote(query); // To avoid problems with removing notes, ignoring suspended user for now
				if (me) {
					const noteAndRenoteColumns = ['note', 'renote'];
					this.queryService.generateMutedUserQueryForNotes(query, me, { noteColumns: noteAndRenoteColumns });
					this.queryService.generateBlockedUserQueryForNotes(query, me, { noteColumns: noteAndRenoteColumns });
				}

				if (hasSearchTerms) {
					for (const [i, word] of searchWords.entries()) {
						const key = `search${i}`;
						// 時限非公開になり得るノートでは SQL の一致結果を信用せず、候補としてだけ残す。
						// そうしないと limit 適用後の件数差から、非表示ノートの本文への一致有無が分かる。
						query.andWhere(`(NOT (${contentStableSql}) OR note.text ILIKE :${key} OR note.cw ILIKE :${key})`);
						query.setParameter(key, `%${sqlLikeEscape(word)}%`);
					}
				}

				return query.limit(limit);
			};

			if (ps.search == null) {
				const scanWindow = resolveGeneratedDateWindow(ps, this.idService);
				return await this.anonymousNoteVisibilityService.scanAndPackVisibleNotes({
					sinceId: scanWindow.sinceId,
					untilId: scanWindow.untilId,
					limit: ps.limit,
					me,
					fetchBatch: window => buildQuery(window.sinceId, window.untilId, window.limit).getMany(),
				});
			}

			const matchesSearch = (note: { text?: string | null; cw?: string | null }) => searchWords.every(word => {
				const needle = word.toLowerCase();
				return (note.text ?? '').toLowerCase().includes(needle) || (note.cw ?? '').toLowerCase().includes(needle);
			});
			const scanWindow = resolveInclusiveDateWindow(ps, this.idService);
			const scanBatchSize = Math.min(100, Math.max(ps.limit * 2, 20));
			const scan = await scanIdOrderedWindow({
				ascending: scanWindow.ascending,
				sinceId: scanWindow.sinceId,
				untilId: scanWindow.untilId,
				targetCount: ps.limit,
				batchSize: scanBatchSize,
				scanLimit: TIMELINE_SCAN_BUDGET,
				fetchBatch: window => buildQuery(window.sinceId, window.untilId, window.limit).getMany(),
				getId: note => note.id,
				selectBatch: async batch => {
					const batchById = new Map(batch.map(note => [note.id, note]));
					const packed = await this.noteEntityService.packMany(batch, me);
					// hidden placeholder 自体も件数も残さず、非表示ノートの本文が検索条件へ影響しないようにする。
					// SQLで絞り込めた安定したノートはILIKEの結果をそのまま使い、時限設定などで
					// 表示状態が変わり得るノートだけpack後の本文で再判定する。
					return packed.filter(note => {
						const source = batchById.get(note.id);
						return !note.isHidden && (source != null && isContentStable(source) ? true : matchesSearch(note));
					});
				},
			});

			return scan.items;
		});
	}
}
