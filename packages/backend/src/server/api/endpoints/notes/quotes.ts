/*
 * SPDX-FileCopyrightText: syuilo and other misskey contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { Brackets } from 'typeorm';
import { Inject, Injectable } from '@nestjs/common';
import type { MiMeta, NotesRepository } from '@/models/_.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { QueryService } from '@/core/QueryService.js';
import { AnonymousNoteVisibilityService } from '@/core/AnonymousNoteVisibilityService.js';
import { DI } from '@/di-symbols.js';
export const meta = {
	tags: ['notes'],
	requireCredential: false,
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
		noteId: { type: 'string', format: 'misskey:id' },
		sinceId: { type: 'string', format: 'misskey:id' },
		untilId: { type: 'string', format: 'misskey:id' },
		limit: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
	},
	required: ['noteId'],
} as const;
@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.meta)
		private serverSettings: MiMeta,
		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,
		private queryService: QueryService,
		private anonymousNoteVisibilityService: AnonymousNoteVisibilityService,
	) {
		super(meta, paramDef, async (ps, me) => {
			if (!me && !this.serverSettings.allowAnonymousQuotes) {
				return [];
			};
			const createQuery = (sinceId: string | null, untilId: string | null) => {
				const query = this.queryService.makePaginationQuery(this.notesRepository.createQueryBuilder('note'), sinceId, untilId)
					.andWhere(new Brackets(qb => {
						qb
							.where('note.renoteId = :noteId', { noteId: ps.noteId })
							.andWhere(new Brackets(qb => {
								qb
									.where('note.text IS NOT NULL')
									.orWhere('note.fileIds != \'{}\'')
									.orWhere('note.hasPoll = TRUE');
							}))
							.andWhere('note.replyId IS NULL');
					}))
					.innerJoinAndSelect('note.user', 'user')
					.leftJoinAndSelect('note.renote', 'renote')
					.leftJoinAndSelect('renote.user', 'renoteUser')
					.leftJoin('note.reply', 'reply')
					.leftJoin('reply.user', 'replyUser');
				this.queryService.generateVisibilityQuery(query, me);
				this.queryService.generateBaseNoteFilteringQuery(query, me);
				return query;
			};

			return await this.anonymousNoteVisibilityService.scanAndPackVisibleNotes({
				sinceId: ps.sinceId ?? null,
				untilId: ps.untilId ?? null,
				limit: ps.limit,
				me,
				fetchBatch: window => createQuery(window.sinceId ?? null, window.untilId ?? null).limit(window.limit).getMany(),
			});
		});
	}
}
