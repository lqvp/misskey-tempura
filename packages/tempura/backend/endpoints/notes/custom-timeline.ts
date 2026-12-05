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
import { createPackedNotePredicate, needsPackedNotePostFiltering } from '@tempura/backend/misc/packed-note-filter.js';
import { TIMELINE_SCAN_BUDGET, resolveInclusiveDateWindow, scanIdOrderedWindow } from '@tempura/backend/misc/timeline-cursor.js';
import { ApiError } from '@/server/api/error.js';
import { ApiLoggerService } from '@/server/api/ApiLoggerService.js';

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
		private apiLoggerService: ApiLoggerService,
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
			const packedNoteFilterOptions = {
				includeKeywords,
				excludeKeywords,
				renoteFilter: ps.renoteFilter,
				fileFilter: ps.fileFilter,
				cwFilter: ps.cwFilter,
				pollFilter: ps.pollFilter,
				quoteFilter: ps.quoteFilter,
				visibilityFilter: ps.visibilityFilter,
			};

			const scanWindow = resolveInclusiveDateWindow({
				sinceId: ps.sinceId,
				untilId: ps.untilId,
				sinceDate: ps.sinceDate,
				untilDate: ps.untilDate,
			}, this.idService);
			const buildQuery = (sinceId: string | undefined, untilId: string | undefined, limit: number) => {
				const query = this.queryService.makePaginationQuery(this.notesRepository.createQueryBuilder('note'), sinceId, untilId)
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
				// 内容や引用形式に関わる条件は、pack時の非表示処理や公開範囲降格の影響を受ける。
				// 非表示になり得るノートではSQL事前絞り込みを素通りさせ、pack後の表示状態で最終判定する。
				const contentStableSql = '(note."userId" = :meId OR ("user"."makeNotesHiddenBefore" IS NULL AND "user"."makeNotesFollowersOnlyBefore" IS NULL AND note.visibility IN (\'public\', \'public_non_ltl\', \'home\')))';
				const andPackedAwareWhere = (condition: string) => {
					query.andWhere(`(NOT (${contentStableSql}) OR (${condition}))`);
				};
				const visibilityStableSql = '("user"."makeNotesFollowersOnlyBefore" IS NULL OR note.visibility NOT IN (\'public\', \'home\', \'public_non_ltl\'))';
				const andVisibilityAwareWhere = (condition: string) => {
					query.andWhere(`(NOT (${visibilityStableSql}) OR (${condition}))`);
				};
				if (ps.localOnlyFilter === 'only') query.andWhere('note.localOnly = true');
				else if (ps.localOnlyFilter === 'exclude') query.andWhere('note.localOnly = false');
				if (ps.channelFilter === 'only') query.andWhere('note.channelId IS NOT NULL');
				else if (ps.channelFilter === 'exclude') query.andWhere('note.channelId IS NULL');
				if (ps.fileFilter === 'only') andPackedAwareWhere('note."fileIds" != \'{}\'');
				else if (ps.fileFilter === 'exclude') andPackedAwareWhere('note."fileIds" = \'{}\'');
				if (ps.cwFilter === 'only') andPackedAwareWhere('note.cw IS NOT NULL');
				else if (ps.cwFilter === 'exclude') andPackedAwareWhere('note.cw IS NULL');
				if (ps.pollFilter === 'only') andPackedAwareWhere('note."hasPoll" = true');
				else if (ps.pollFilter === 'exclude') andPackedAwareWhere('note."hasPoll" = false');
				if (ps.visibilityFilter !== 'all') andVisibilityAwareWhere('note.visibility = :visibilityFilter');
				if (ps.visibilityFilter !== 'all') query.setParameter('visibilityFilter', ps.visibilityFilter);
				const pureRenoteSql = 'note."renoteId" IS NOT NULL AND note.text IS NULL AND note.cw IS NULL AND note."replyId" IS NULL AND note."fileIds" = \'{}\' AND note."hasPoll" = false';
				const quoteSql = 'note."renoteId" IS NOT NULL AND (note.text IS NOT NULL OR note.cw IS NOT NULL OR note."replyId" IS NOT NULL OR note."fileIds" != \'{}\' OR note."hasPoll" = true)';
				if (ps.quoteFilter === 'only') andPackedAwareWhere(quoteSql);
				else if (ps.quoteFilter === 'exclude') andPackedAwareWhere(`NOT (${quoteSql})`);
				if (ps.renoteFilter === 'only') andPackedAwareWhere(pureRenoteSql);
				else if (ps.renoteFilter === 'exclude') andPackedAwareWhere(`NOT (${pureRenoteSql})`);

				if (includeKeywords.length > 0 && !includeKeywords.some(x => x.includes('\n') || x.includes('\r'))) {
					const conditions: string[] = [];
					for (const [i, keyword] of includeKeywords.entries()) {
						const key = `includeKeyword${i}`;
						const contains = (column: string) => `STRPOS(LOWER(COALESCE(${column}, '')), LOWER(:${key})) > 0`;
						conditions.push(`(${['note.text', 'note.cw', 'note.name', 'renote.text', 'renote.cw', 'renote.name'].map(contains).join(' OR ')})`);
						query.setParameter(key, keyword);
					}
					andPackedAwareWhere(conditions.join(' OR '));
				}

				for (const [i, keyword] of excludeKeywords.entries()) {
					const key = `excludeKeyword${i}`;
					query.setParameter(key, keyword);
					andPackedAwareWhere(`STRPOS(LOWER(COALESCE(note.text, '')), LOWER(:${key})) = 0 AND STRPOS(LOWER(COALESCE(note.cw, '')), LOWER(:${key})) = 0 AND STRPOS(LOWER(COALESCE(note.name, '')), LOWER(:${key})) = 0`);
				}

				// 新しい側へ進む走査で上限側の日時境界もある場合だけ、
				// makePaginationQuery の両端指定時の降順を昇順へ戻す。
				if (scanWindow.ascending && sinceId != null && untilId != null) {
					query.orderBy('note.id', 'ASC');
				}

				return query.limit(limit);
			};

			if (!needsPackedNotePostFiltering(packedNoteFilterOptions)) {
				return await this.noteEntityService.packMany(await buildQuery(scanWindow.sinceId, scanWindow.untilId, ps.limit).getMany(), me);
			}

			const matchesPostFilters = createPackedNotePredicate(packedNoteFilterOptions);
			const scanBatchSize = Math.min(100, Math.max(ps.limit * 2, 20));

			// pack後の条件で落ちた分を補わないと、空ページが履歴終端として扱われる。
			// ただし1リクエストの走査には予算を設け、候補が多い条件で無制限に履歴を読まない。
			const scan = await scanIdOrderedWindow({
				ascending: scanWindow.ascending,
				sinceId: scanWindow.sinceId,
				untilId: scanWindow.untilId,
				targetCount: ps.limit,
				continueWhenEmptyAfterScanLimit: true,
				batchSize: scanBatchSize,
				scanLimit: TIMELINE_SCAN_BUDGET,
				fetchBatch: window => buildQuery(window.sinceId, window.untilId, window.limit).getMany(),
				getId: note => note.id,
				selectBatch: async batch => {
					const packed = await this.noteEntityService.packMany(batch, me);
					return packed.filter(matchesPostFilters);
				},
			});

			if (scan.scanned > TIMELINE_SCAN_BUDGET) {
				this.apiLoggerService.logger.warn('Custom timeline scan exceeded the scan budget', {
					scanned: scan.scanned,
					scanBudget: TIMELINE_SCAN_BUDGET,
				});
			}

			return scan.items;
		});
	}
}
