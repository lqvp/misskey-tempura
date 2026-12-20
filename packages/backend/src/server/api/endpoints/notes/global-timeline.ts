/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { Brackets } from 'typeorm';
import type { MiMeta, NotesRepository } from '@/models/_.js';
import type { Packed } from '@/misc/json-schema.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { QueryService } from '@/core/QueryService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import ActiveUsersChart from '@/core/chart/charts/active-users.js';
import { DI } from '@/di-symbols.js';
import { RoleService } from '@/core/RoleService.js';
import { AnonymousNoteVisibilityService } from '@/core/AnonymousNoteVisibilityService.js';
import { IdService } from '@/core/IdService.js';
import { resolveGeneratedDateWindow } from '@/misc/timeline-cursor.js';
import { ApiError } from '../../error.js';

function hideEmbeddedLocalNotes(note: Packed<'Note'>, noteEntityService: NoteEntityService): void {
	const seen = new Set<Packed<'Note'>>();
	const visit = (packedNote: Packed<'Note'>) => {
		if (seen.has(packedNote)) return;
		seen.add(packedNote);
		if (packedNote.user.host == null) noteEntityService.hideNote(packedNote);
		if (packedNote.reply) visit(packedNote.reply);
		if (packedNote.renote) visit(packedNote.renote);
	};

	if (note.reply) visit(note.reply);
	if (note.renote) visit(note.renote);
}

export const meta = {
	anonymousAccess: {
		flag: 'allowAnonymousGlobalTimeline',
		deny: { type: 'emptyArray' },
	},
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

	errors: {
		gtlDisabled: {
			message: 'Global timeline has been disabled.',
			code: 'GTL_DISABLED',
			id: '0332fc13-6ab2-4427-ae80-a9fadffd1a6b',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		withFiles: { type: 'boolean', default: false },
		withRenotes: { type: 'boolean', default: true },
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

		private noteEntityService: NoteEntityService,
		private queryService: QueryService,
		private roleService: RoleService,
		private activeUsersChart: ActiveUsersChart,
		private idService: IdService,
		private anonymousNoteVisibilityService: AnonymousNoteVisibilityService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const policies = await this.roleService.getUserPolicies(me ? me.id : null);
			if (!policies.gtlAvailable) {
				throw new ApiError(meta.errors.gtlDisabled);
			}

			//#region Construct query
			const { sinceId, untilId } = resolveGeneratedDateWindow(ps, this.idService);
			const createQuery = (sinceId: string | null, untilId: string | null) => {
				const query = this.queryService.makePaginationQuery(this.notesRepository.createQueryBuilder('note'),
					sinceId, untilId)
					.andWhere(new Brackets((qb) => {
						qb.orWhere('note.visibility = \'public\'');
						qb.orWhere('note.visibility = \'public_non_ltl\'');
					}))
					.andWhere('note.channelId IS NULL')
					.innerJoinAndSelect('note.user', 'user')
					.leftJoinAndSelect('note.reply', 'reply')
					.leftJoinAndSelect('note.renote', 'renote')
					.leftJoinAndSelect('reply.user', 'replyUser')
					.leftJoinAndSelect('renote.user', 'renoteUser');

				if (me == null && !this.serverSettings.allowAnonymousLocalTimeline) {
					query.andWhere('note.userHost IS NOT NULL');
					query.andWhere(new Brackets(qb => {
						qb.where('note.renoteId IS NULL');
						qb.orWhere('renote.userHost IS NOT NULL');
						qb.orWhere(new Brackets(qb2 => {
							qb2.where('note.text IS NOT NULL');
							qb2.orWhere('note.cw IS NOT NULL');
							qb2.orWhere('note.replyId IS NOT NULL');
							qb2.orWhere('note.hasPoll = TRUE');
							qb2.orWhere('note.fileIds != \'{}\'');
							qb2.orWhere('(note.name != \'\' AND COALESCE(note.url, note.uri) != \'\')');
						}));
					}));
				}

				this.queryService.generateBaseNoteFilteringQuery(query, me);
				if (me == null) {
					query.andWhere('user.requireSigninToViewContents = FALSE');
					query.andWhere('(renoteUser.id IS NULL OR renoteUser.requireSigninToViewContents = FALSE)');
					query.andWhere('(replyUser.id IS NULL OR replyUser.requireSigninToViewContents = FALSE)');
					this.queryService.generateUgcVisibilityQueryForVisitor(query);
				}
				if (me) this.queryService.generateMutedUserRenotesQueryForNotes(query, me);
				if (me) this.queryService.generateMutedUserQuoteQueryForNotes(query, me);

				if (ps.withFiles) {
					query.andWhere('note.fileIds != \'{}\'');
				}

				if (ps.withRenotes === false) {
					query.andWhere(new Brackets(qb => {
						qb.where('note.renoteId IS NULL');
						qb.orWhere(new Brackets(qb => {
							qb.where('note.text IS NOT NULL');
							qb.orWhere('note.fileIds != \'{}\'');
							qb.orWhere('0 < (SELECT COUNT(*) FROM poll WHERE poll."noteId" = note.id)');
						}));
					}));
				}
				return query;
			};
			//#endregion

			const packedTimeline = await this.anonymousNoteVisibilityService.scanAndPackVisibleNotes({
				sinceId,
				untilId,
				limit: ps.limit,
				me,
				fetchBatch: window => createQuery(window.sinceId ?? null, window.untilId ?? null).limit(window.limit).getMany(),
			});

			process.nextTick(() => {
				if (me) {
					this.activeUsersChart.read(me);
				}
			});

			if (me != null || this.serverSettings.allowAnonymousLocalTimeline) return packedTimeline;

			return packedTimeline.map(note => {
				hideEmbeddedLocalNotes(note, this.noteEntityService);
				return note;
			});
		});
	}
}
