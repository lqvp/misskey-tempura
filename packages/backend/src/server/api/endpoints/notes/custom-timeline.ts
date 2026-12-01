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
import { IdService } from '@/core/IdService.js';
import { FanoutTimelineService } from '@/core/FanoutTimelineService.js';
import type { Packed } from '@/misc/json-schema.js';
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
			id: '6e801884-a014-4132-b67a-88fe75b9375e',
		},

		gtlDisabled: {
			message: 'Global timeline has been disabled.',
			code: 'GTL_DISABLED',
			id: '1d4edcca-b671-4b89-afd2-f1b10fbd43f7',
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
		userIds: { type: 'array', items: { type: 'string', format: 'misskey:id' }, maxItems: 32, default: [] },
		renoteFilter: { type: 'string', enum: ['all', 'exclude', 'only'], default: 'all' },
		replyFilter: { type: 'string', enum: ['include', 'exclude', 'only'], default: 'exclude' },
		fileFilter: { type: 'string', enum: ['all', 'exclude', 'only'], default: 'all' },
		localOnlyFilter: { type: 'string', enum: ['all', 'exclude', 'only'], default: 'all' },
		cwFilter: { type: 'string', enum: ['all', 'exclude', 'only'], default: 'all' },
		pollFilter: { type: 'string', enum: ['all', 'exclude', 'only'], default: 'all' },
		quoteFilter: { type: 'string', enum: ['all', 'exclude', 'only'], default: 'all' },
		channelFilter: { type: 'string', enum: ['all', 'exclude', 'only'], default: 'all' },
		visibilityFilter: { type: 'string', enum: ['all', 'public', 'public_non_ltl', 'home', 'followers', 'specified'], default: 'all' },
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
		private idService: IdService,
		private fanoutTimelineService: FanoutTimelineService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const listIds = ps.listIds ?? [];
			const relayIds = ps.relayIds ?? [];
			const includeKeywordParams = ps.includeKeywords ?? [];
			const excludeKeywordParams = ps.excludeKeywords ?? [];
			const filterUserIds = ps.userIds ?? [];
			const ownedLists = listIds.length === 0 ? [] : await this.userListsRepository.find({
				where: { id: In(listIds), userId: me.id },
			});
			const acceptedRelays = relayIds.length === 0 ? [] : await this.relaysRepository.find({
				where: { id: In(relayIds), status: 'accepted' },
			});
			const policies = await this.roleService.getUserPolicies(me.id);
			const localTimelineDenied = (ps.useLocal || ps.useSocial) && !policies.ltlAvailable;
			const globalTimelineDenied = ps.useGlobal && !policies.gtlAvailable;

			const relayNoteIds = (await Promise.all(acceptedRelays.map(relay => this.fanoutTimelineService.get(`relayTimeline:${relay.id}`)))).flat();

			const sourceConditions: string[] = [];
			const parameters: Record<string, unknown> = { meId: me.id };

			const addHomeCondition = () => {
				sourceConditions.push(`(note."channelId" IS NULL AND (note."userId" = :meId OR note."userId" IN (SELECT "followeeId" FROM "following" WHERE "followerId" = :meId)))`);
				sourceConditions.push(`note."channelId" IN (SELECT "followeeId" FROM "channel_following" WHERE "followerId" = :meId)`);
			};

			if (ps.useHome || (ps.useSocial && policies.ltlAvailable)) addHomeCondition();
			if ((ps.useLocal || ps.useSocial) && policies.ltlAvailable) {
				sourceConditions.push('(note.visibility = \'public\' AND note."userHost" IS NULL AND note."channelId" IS NULL)');
			}
			if (ps.useGlobal && policies.gtlAvailable) {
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

			if (sourceConditions.length === 0) {
				if (localTimelineDenied) throw new ApiError(meta.errors.ltlDisabled);
				if (globalTimelineDenied) throw new ApiError(meta.errors.gtlDisabled);
				throw new ApiError(meta.errors.noSources);
			}

			const includeKeywords = includeKeywordParams.map(x => x.trim()).filter(x => x !== '');
			const excludeKeywords = excludeKeywordParams.map(x => x.trim()).filter(x => x !== '');
			const keywordFiltering = includeKeywords.length > 0 || excludeKeywords.length > 0;

			const useDateBounds = ps.sinceId == null && ps.untilId == null;
			const ascending = (ps.sinceId != null || ps.sinceDate != null) && ps.untilId == null && ps.untilDate == null;
			// 日時から採番されるIDは同じ時刻でも呼び出しごとに変わるため、
			// 走査中に境界が動かないようリクエストごとに一度だけ採番する。
			const sinceDateBoundary = useDateBounds && ps.sinceDate != null ? this.idService.gen(ps.sinceDate) : null;
			const untilDateBoundary = useDateBounds && ps.untilDate != null ? this.idService.gen(ps.untilDate) : null;
			const buildQuery = (sinceId: string | undefined, untilId: string | undefined, limit: number) => {
				const effectiveSinceId = sinceId ?? sinceDateBoundary ?? undefined;
				const effectiveUntilId = untilId ?? untilDateBoundary ?? undefined;
				const query = this.queryService.makePaginationQuery(this.notesRepository.createQueryBuilder('note'), effectiveSinceId, effectiveUntilId)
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

				if (filterUserIds.length > 0) {
					query.andWhere('note.userId IN (:...filterUserIds)', { filterUserIds });
				}
				if (ps.replyFilter === 'exclude') {
					query.andWhere(new Brackets(qb => {
						qb.where('note.replyId IS NULL')
							.orWhere('note.replyUserId = note.userId');
					}));
				} else if (ps.replyFilter === 'only') {
					query.andWhere('note.replyId IS NOT NULL');
				}
				if (ps.fileFilter === 'only') {
					query.andWhere('note.fileIds != \'{}\'');
				} else if (ps.fileFilter === 'exclude') {
					query.andWhere('note.fileIds = \'{}\'');
				}
				if (ps.localOnlyFilter === 'only') query.andWhere('note.localOnly = true');
				else if (ps.localOnlyFilter === 'exclude') query.andWhere('note.localOnly = false');
				if (ps.cwFilter === 'only') query.andWhere('note.cw IS NOT NULL');
				else if (ps.cwFilter === 'exclude') query.andWhere('note.cw IS NULL');
				if (ps.pollFilter === 'only') query.andWhere('note.hasPoll = true');
				else if (ps.pollFilter === 'exclude') query.andWhere('note.hasPoll = false');
				if (ps.channelFilter === 'only') query.andWhere('note.channelId IS NOT NULL');
				else if (ps.channelFilter === 'exclude') query.andWhere('note.channelId IS NULL');
				if (ps.visibilityFilter !== 'all') query.andWhere('note.visibility = :visibilityFilter', { visibilityFilter: ps.visibilityFilter });
				const quoteCondition = new Brackets(qb => {
					qb.where('note.renoteId IS NOT NULL');
					qb.andWhere(new Brackets(qb2 => {
						qb2.where('note.text IS NOT NULL');
						qb2.orWhere('note.cw IS NOT NULL');
						qb2.orWhere('note.replyId IS NOT NULL');
						qb2.orWhere('note.fileIds != \'{}\'');
						qb2.orWhere('note.hasPoll = true');
					}));
				});
				if (ps.quoteFilter === 'only') query.andWhere(quoteCondition);
				else if (ps.quoteFilter === 'exclude') {
					query.andWhere(new Brackets(qb => {
						qb.where('note.renoteId IS NULL');
						qb.orWhere(new Brackets(qb2 => {
							qb2.where('note.text IS NULL');
							qb2.andWhere('note.cw IS NULL');
							qb2.andWhere('note.replyId IS NULL');
							qb2.andWhere('note.fileIds = \'{}\'');
							qb2.andWhere('note.hasPoll = false');
						}));
					}));
				}
				if (ps.renoteFilter === 'exclude') {
					query.andWhere(new Brackets(qb => {
						qb.where('note.renoteId IS NULL');
						qb.orWhere(new Brackets(qb2 => {
							qb2.where('note.text IS NOT NULL');
							qb2.orWhere('note.cw IS NOT NULL');
							qb2.orWhere('note.replyId IS NOT NULL');
							qb2.orWhere('note.fileIds != \'{}\'');
							qb2.orWhere('0 < (SELECT COUNT(*) FROM poll WHERE poll."noteId" = note.id)');
						}));
					}));
				} else if (ps.renoteFilter === 'only') {
					query.andWhere('note."renoteId" IS NOT NULL AND note.text IS NULL AND note.cw IS NULL AND note."replyId" IS NULL AND note."fileIds" = \'{}\' AND NOT EXISTS (SELECT 1 FROM poll WHERE poll."noteId" = note.id)');
				}

				// SQL はあくまで候補の事前絞り込みに使い、最終判定は pack 後の本文だけに対して行う。
				// include は隠れた renote 本文まで候補に含めても false positive にしかならないが、
				// exclude を renote に掛けると非表示本文の有無を結果から推測できるため掛けない。
				if (includeKeywords.length > 0) {
					query.andWhere(new Brackets(qb => {
						for (const [i, keyword] of includeKeywords.entries()) {
							const key = `includeKeyword${i}`;
							const contains = (column: string) => `STRPOS(LOWER(COALESCE(${column}, '')), LOWER(:${key})) > 0`;
							const condition = `(${['note.text', 'note.cw', 'renote.text', 'renote.cw'].map(contains).join(' OR ')})`;
							if (i === 0) qb.where(condition, { [key]: keyword });
							else qb.orWhere(condition, { [key]: keyword });
						}
					}));
				}

				for (const [i, keyword] of excludeKeywords.entries()) {
					const key = `excludeKeyword${i}`;
					query.andWhere(`STRPOS(LOWER(COALESCE(note.text, '')), LOWER(:${key})) = 0 AND STRPOS(LOWER(COALESCE(note.cw, '')), LOWER(:${key})) = 0`, { [key]: keyword });
				}

				// 新しい側へ進む走査で上限側の日時境界もある場合だけ、
				// makePaginationQuery の両端指定時の降順を昇順へ戻す。
				if (ascending && effectiveSinceId != null && effectiveUntilId != null) {
					query.orderBy('note.id', 'ASC');
				}

				return query.limit(limit);
			};

			if (!keywordFiltering) {
				return await this.noteEntityService.packMany(await buildQuery(ps.sinceId, ps.untilId, ps.limit).getMany(), me);
			}

			const keywordText = (note: Packed<'Note'>): string => {
				const renote = note.renote != null && typeof note.renote === 'object' ? note.renote : null;
				return [note.text, note.cw, renote?.text, renote?.cw].filter((x): x is string => typeof x === 'string').join('\n').toLowerCase();
			};
			const matchesKeywords = (note: Packed<'Note'>): boolean => {
				if (note.isHidden) return false;
				const text = keywordText(note);
				if (includeKeywords.length > 0 && !includeKeywords.some(x => text.includes(x.toLowerCase()))) return false;
				if (excludeKeywords.some(x => text.includes(x.toLowerCase()))) return false;
				return true;
			};

			const results: Packed<'Note'>[] = [];
			let sinceId = ps.sinceId;
			let untilId = ps.untilId;
			const scanLimit = Math.min(100, Math.max(ps.limit * 2, 20));

			// pack後の条件で落ちた分を補わないと、空ページが履歴終端として扱われる。
			// そのため上限を設けず、十分な件数になるか候補が尽きるまでカーソルを進める。
			while (results.length < ps.limit) {
				const batch = await buildQuery(sinceId, untilId, scanLimit).getMany();
				if (batch.length === 0) break;

				const packed = await this.noteEntityService.packMany(batch, me);
				for (const note of packed) {
					if (!matchesKeywords(note)) continue;
					results.push(note);
					if (results.length >= ps.limit) break;
				}

				if (batch.length < scanLimit) break;
				const cursor = batch.at(-1)?.id;
				if (cursor == null) break;
				if (ascending) sinceId = cursor;
				else untilId = cursor;
			}

			return results;
		});
	}
}
