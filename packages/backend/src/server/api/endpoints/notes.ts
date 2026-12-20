/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import type { MiMeta, NotesRepository } from '@/models/_.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { QueryService } from '@/core/QueryService.js';
import { DI } from '@/di-symbols.js';
import { AnonymousNoteVisibilityService } from '@/core/AnonymousNoteVisibilityService.js';
import { resolveGeneratedDateWindow } from '@/misc/timeline-cursor.js';
import { IdService } from '@/core/IdService.js';

export const meta = {
	tags: ['notes'],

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
		local: { type: 'boolean', default: false },
		reply: { type: 'boolean' },
		renote: { type: 'boolean' },
		withFiles: { type: 'boolean' },
		poll: { type: 'boolean' },
		limit: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
		sinceId: { type: 'string', format: 'misskey:id' },
		untilId: { type: 'string', format: 'misskey:id' },
		sinceDate: { type: 'integer' },
		untilDate: { type: 'integer' },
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

		private queryService: QueryService,
		private idService: IdService,
		private anonymousNoteVisibilityService: AnonymousNoteVisibilityService,
	) {
		super(meta, paramDef, async (ps, me) => {
			if (me == null && !this.serverSettings.allowAnonymousNotes) return [];

			const { sinceId, untilId } = resolveGeneratedDateWindow(ps, this.idService);
			const createQuery = (sinceId: string | null, untilId: string | null) => {
				const query = this.queryService.makePaginationQuery(this.notesRepository.createQueryBuilder('note'), sinceId, untilId)
					.andWhere('note.visibility IN (\'public\', \'public_non_ltl\')')
					.andWhere('note.localOnly = FALSE')
					.innerJoinAndSelect('note.user', 'user')
					.leftJoinAndSelect('note.reply', 'reply')
					.leftJoinAndSelect('note.renote', 'renote')
					.leftJoinAndSelect('reply.user', 'replyUser')
					.leftJoinAndSelect('renote.user', 'renoteUser');

				if (ps.local) {
					query.andWhere('note.userHost IS NULL');
				}

				if (me == null) this.queryService.generateUgcVisibilityQueryForVisitor(query);
				this.queryService.generateBlockedHostQueryForNote(query);
				this.queryService.generateSuspendedUserQueryForNote(query);

				if (ps.reply !== undefined) {
					query.andWhere(ps.reply ? 'note.replyId IS NOT NULL' : 'note.replyId IS NULL');
				}

				if (ps.renote !== undefined) {
					query.andWhere(ps.renote ? 'note.renoteId IS NOT NULL' : 'note.renoteId IS NULL');
				}

				if (ps.withFiles !== undefined) {
					query.andWhere(ps.withFiles ? 'note.fileIds != \'{}\'' : 'note.fileIds = \'{}\'');
				}

				if (ps.poll !== undefined) {
					query.andWhere(ps.poll ? 'note.hasPoll = TRUE' : 'note.hasPoll = FALSE');
				}

				// TODO
				//if (bot != undefined) {
				//	query.isBot = bot;
				//}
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
