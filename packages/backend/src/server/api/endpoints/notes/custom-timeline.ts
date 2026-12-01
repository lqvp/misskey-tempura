/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Brackets, In } from 'typeorm';
import { Inject, Injectable } from '@nestjs/common';
import type { NotesRepository, UserListsRepository, RelaysRepository } from '@/models/_.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { DI } from '@/di-symbols.js';
import { QueryService } from '@/core/QueryService.js';
import { RoleService } from '@/core/RoleService.js';
import { FanoutTimelineService } from '@/core/FanoutTimelineService.js';
import { ApiError } from '../../error.js';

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

	errors: {
		ltlDisabled: {
			message: 'Local timeline has been disabled.',
			code: 'LTL_DISABLED',
			id: '45a6eb02-7695-4393-b023-dd3be9aaaefd',
		},

		gtlDisabled: {
			message: 'Global timeline has been disabled.',
			code: 'GTL_DISABLED',
			id: '0332fc13-6ab2-4427-ae80-a9fadffd1a6b',
		},

		noSources: {
			message: 'No timeline sources specified.',
			code: 'NO_SOURCES',
			id: '8d57e9d5-b775-43c9-a820-10f28eeeb082',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		useHome: { type: 'boolean', default: false },
		useLocal: { type: 'boolean', default: false },
		useSocial: { type: 'boolean', default: false },
		useGlobal: { type: 'boolean', default: false },
		listIds: { type: 'array', items: { type: 'string', format: 'misskey:id' }, maxItems: 32, default: [] },
		relayIds: { type: 'array', items: { type: 'string', format: 'misskey:id' }, maxItems: 32, default: [] },
		includeKeywords: { type: 'array', items: { type: 'string', maxLength: 128 }, maxItems: 32, default: [] },
		excludeKeywords: { type: 'array', items: { type: 'string', maxLength: 128 }, maxItems: 32, default: [] },
		withFiles: { type: 'boolean', default: false },
		withRenotes: { type: 'boolean', default: true },
		withReplies: { type: 'boolean', default: false },
		limit: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
		allowPartial: { type: 'boolean', default: false },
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
		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,

		@Inject(DI.userListsRepository)
		private userListsRepository: UserListsRepository,

		@Inject(DI.relaysRepository)
		private relaysRepository: RelaysRepository,

		private noteEntityService: NoteEntityService,
		private queryService: QueryService,
		private roleService: RoleService,
		private fanoutTimelineService: FanoutTimelineService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const listIds = ps.listIds ?? [];
			const relayIds = ps.relayIds ?? [];
			const includeKeywordParams = ps.includeKeywords ?? [];
			const excludeKeywordParams = ps.excludeKeywords ?? [];
			const ownedLists = listIds.length === 0 ? [] : await this.userListsRepository.find({
				where: { id: In(listIds), userId: me.id },
			});
			const acceptedRelays = relayIds.length === 0 ? [] : await this.relaysRepository.find({
				where: { id: In(relayIds), status: 'accepted' },
			});
			const policies = await this.roleService.getUserPolicies(me.id);
			if ((ps.useLocal || ps.useSocial) && !policies.ltlAvailable) throw new ApiError(meta.errors.ltlDisabled);
			if (ps.useGlobal && !policies.gtlAvailable) throw new ApiError(meta.errors.gtlDisabled);

			const relayNoteIds = (await Promise.all(acceptedRelays.map(relay => this.fanoutTimelineService.get(`relayTimeline:${relay.id}`)))).flat();

			const sourceConditions: string[] = [];
			const parameters: Record<string, unknown> = { meId: me.id };

			const addHomeCondition = () => {
				sourceConditions.push(`(note."channelId" IS NULL AND (note."userId" = :meId OR note."userId" IN (SELECT "followeeId" FROM "following" WHERE "followerId" = :meId)))`);
				sourceConditions.push(`note."channelId" IN (SELECT "followeeId" FROM "channel_following" WHERE "followerId" = :meId)`);
			};

			if (ps.useHome || ps.useSocial) addHomeCondition();
			if (ps.useLocal || ps.useSocial) {
				sourceConditions.push('(note.visibility = \'public\' AND note."userHost" IS NULL AND note."channelId" IS NULL)');
			}
			if (ps.useGlobal) {
				sourceConditions.push('((note.visibility = \'public\' OR note.visibility = \'public_non_ltl\') AND note."channelId" IS NULL)');
			}
			if (ownedLists.length > 0) {
				parameters.listIds = ownedLists.map(list => list.id);
				sourceConditions.push('(note."channelId" IS NULL AND note."userId" IN (SELECT "userId" FROM "user_list_membership" WHERE "userListId" IN (:...listIds)))');
			}
			if (acceptedRelays.length > 0) {
				if (relayNoteIds.length > 0) {
					parameters.relayNoteIds = relayNoteIds;
					sourceConditions.push('note.id IN (:...relayNoteIds)');
				} else {
					// 配送履歴がまだない受付済みリレーも有効な受信元として扱い、空のTLを返す
					sourceConditions.push('1 = 0');
				}
			}

			if (sourceConditions.length === 0) throw new ApiError(meta.errors.noSources);

			const query = this.queryService.makePaginationQuery(this.notesRepository.createQueryBuilder('note'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate)
				.andWhere(new Brackets(qb => {
					for (const [i, condition] of sourceConditions.entries()) {
						if (i === 0) qb.where(condition, parameters);
						else qb.orWhere(condition, parameters);
					}
				}))
				.innerJoinAndSelect('note.user', 'user')
				.leftJoinAndSelect('note.reply', 'reply')
				.leftJoinAndSelect('note.renote', 'renote')
				.leftJoinAndSelect('reply.user', 'replyUser')
				.leftJoinAndSelect('renote.user', 'renoteUser');

			this.queryService.generateVisibilityQuery(query, me);
			this.queryService.generateBaseNoteFilteringQuery(query, me);
			this.queryService.generateMutedUserRenotesQueryForNotes(query, me);
			this.queryService.generateMutedUserQuoteQueryForNotes(query, me);

			if (!ps.withReplies) {
				query.andWhere(new Brackets(qb => {
					qb.where('note.replyId IS NULL')
						.orWhere('note.replyUserId = note.userId');
				}));
			}
			if (ps.withFiles) query.andWhere('note.fileIds != \'{}\'');
			if (!ps.withRenotes) {
				query.andWhere(new Brackets(qb => {
					qb.where('note.renoteId IS NULL');
					qb.orWhere(new Brackets(qb2 => {
						qb2.where('note.text IS NOT NULL');
						qb2.orWhere('note.fileIds != \'{}\'');
						qb2.orWhere('0 < (SELECT COUNT(*) FROM poll WHERE poll."noteId" = note.id)');
					}));
				}));
			}

			const includeKeywords = includeKeywordParams.map(x => x.trim()).filter(x => x !== '');
			if (includeKeywords.length > 0) {
				query.andWhere(new Brackets(qb => {
					for (const [i, keyword] of includeKeywords.entries()) {
						const key = `includeKeyword${i}`;
						const condition = `(COALESCE(note.text, '') ILIKE '%' || :${key} || '%' OR COALESCE(note.cw, '') ILIKE '%' || :${key} || '%')`;
						if (i === 0) qb.where(condition, { [key]: keyword });
						else qb.orWhere(condition, { [key]: keyword });
					}
				}));
			}

			for (const [i, keyword] of excludeKeywordParams.map(x => x.trim()).filter(x => x !== '').entries()) {
				const key = `excludeKeyword${i}`;
				query.andWhere(`COALESCE(note.text, '') NOT ILIKE '%' || :${key} || '%' AND COALESCE(note.cw, '') NOT ILIKE '%' || :${key} || '%'`, { [key]: keyword });
			}

			return await this.noteEntityService.packMany(await query.limit(ps.limit).getMany(), me);
		});
	}
}
