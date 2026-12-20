/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Brackets } from 'typeorm';
import { Inject, Injectable } from '@nestjs/common';
import type { MiMeta, NotesRepository } from '@/models/_.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { QueryService } from '@/core/QueryService.js';
import { AnonymousNoteVisibilityService } from '@/core/AnonymousNoteVisibilityService.js';
import { IdService } from '@/core/IdService.js';
import { resolveGeneratedDateWindow } from '@/misc/timeline-cursor.js';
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
		limit: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
		sinceId: { type: 'string', format: 'misskey:id' },
		untilId: { type: 'string', format: 'misskey:id' },
		sinceDate: { type: 'integer' },
		untilDate: { type: 'integer' },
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
		private idService: IdService,
		private anonymousNoteVisibilityService: AnonymousNoteVisibilityService,
	) {
		super(meta, paramDef, async (ps, me) => {
			if (!me && !this.serverSettings.allowAnonymousReplies) {
				return [];
			}
			const { sinceId, untilId } = resolveGeneratedDateWindow(ps, this.idService);
			const createQuery = (sinceId: string | null, untilId: string | null) => {
				const query = this.queryService.makePaginationQuery(this.notesRepository.createQueryBuilder('note'), sinceId, untilId)
					.andWhere(new Brackets(qb => {
						qb
							.where('note.replyId = :noteId', { noteId: ps.noteId })
							.orWhere(new Brackets(qb => {
								qb
									.where('note.renoteId = :noteId', { noteId: ps.noteId })
									.andWhere(new Brackets(qb => {
										qb
											.where('note.text IS NOT NULL')
											.orWhere('note.fileIds != \'{}\'')
											.orWhere('note.hasPoll = TRUE');
									}));
							}));
					}))
					.innerJoinAndSelect('note.user', 'user')
					.leftJoinAndSelect('note.reply', 'reply')
					.leftJoinAndSelect('note.renote', 'renote')
					.leftJoinAndSelect('reply.user', 'replyUser')
					.leftJoinAndSelect('renote.user', 'renoteUser');

				this.queryService.generateVisibilityQuery(query, me);
				this.queryService.generateBaseNoteFilteringQuery(query, me);
				return query;
			};

			const packedNotes = await this.anonymousNoteVisibilityService.scanAndPackVisibleNotes({
				sinceId,
				untilId,
				limit: ps.limit,
				me,
				fetchBatch: window => createQuery(window.sinceId ?? null, window.untilId ?? null).limit(window.limit).getMany(),
			});

			// Do not disclose internal scheduling/delivery metadata for notes
			// hidden from the caller (matches the redaction notes/show applies
			// to anonymous callers).
			for (const packedNote of packedNotes) {
				if (me == null || packedNote.isHidden) {
					packedNote.deleteAt = undefined;
					packedNote.deliveryTargets = undefined;
				}
			}

			return packedNotes;
		});
	}
}
