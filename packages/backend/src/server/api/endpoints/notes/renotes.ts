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
import { GetterService } from '@/server/api/GetterService.js';
import { ApiError } from '../../error.js';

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

	errors: {
		noSuchNote: {
			message: 'No such note.',
			code: 'NO_SUCH_NOTE',
			id: '12908022-2e21-46cd-ba6a-3edaf6093f46',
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
		private getterService: GetterService,
		private idService: IdService,
		private anonymousNoteVisibilityService: AnonymousNoteVisibilityService,
	) {
		super(meta, paramDef, async (ps, me) => {
			if (!me && !this.serverSettings.allowAnonymousRenotes) {
				return [];
			};
			const note = await this.getterService.getNote(ps.noteId).catch(err => {
				if (err.id === '9725d0ce-ba28-4dde-95a7-2cbb2c15de24') throw new ApiError(meta.errors.noSuchNote);
				throw err;
			});

			const { sinceId, untilId } = resolveGeneratedDateWindow(ps, this.idService);
			const createQuery = (sinceId: string | null, untilId: string | null) => {
				const query = this.queryService.makePaginationQuery(this.notesRepository.createQueryBuilder('note'), sinceId, untilId)
					.andWhere('note.renoteId = :renoteId', { renoteId: note.id })
					.andWhere(new Brackets(qb => {
						qb.where('note.text IS NULL')
							.andWhere('note.fileIds = \'{}\'')
							.andWhere('note.hasPoll = FALSE');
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

			return await this.anonymousNoteVisibilityService.scanAndPackVisibleNotes({
				sinceId,
				untilId,
				limit: ps.limit,
				me,
				fetchBatch: window => createQuery(window.sinceId ?? null, window.untilId ?? null).limit(window.limit).getMany(),
			});
		});
	}
}
