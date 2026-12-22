/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, test, expect, vi } from 'vitest';
import { AnonymousNoteVisibilityService } from '@/core/AnonymousNoteVisibilityService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { SearchService } from '@/core/SearchService.js';
import FeaturedEndpoint from '@/server/api/endpoints/notes/featured.js';
import PollRecommendationEndpoint from '@/server/api/endpoints/notes/polls/recommendation.js';
import { FeedService } from '@/server/web/FeedService.js';
import { FanoutTimelineEndpointService } from '@/core/FanoutTimelineEndpointService.js';
import { anonymousWebViewer, unsignedRemoteApViewer, verifiedRemoteApViewer } from '@/misc/viewer-context.js';
import { RoleTimelineChannel } from '@/server/api/stream/channels/role-timeline.js';
import { TIMELINE_SCAN_BUDGET, type TimelineScanBatchWindow } from '@/misc/timeline-cursor.js';

const makeService = (type: any, fields: Record<string, unknown>): any => {
	const service = Object.create(type.prototype);
	for (const [key, value] of Object.entries(fields)) Object.defineProperty(service, key, { value });
	return service;
};

describe('visitor visibility before limits', () => {
	test.each(['local', 'all', 'none'])('Meilisearch applies visitor visibility %s before limiting', async visibility => {
		const search = vi.fn().mockResolvedValue({ hits: [] });
		const service = makeService(SearchService, { meilisearch: {}, meilisearchNoteIndex: { search }, meta: { ugcVisibilityForVisitor: visibility } });
		await service.searchNoteByMeilisearch('test', null, {}, { limit: 2 });
		if (visibility === 'none') {
			expect(search).not.toHaveBeenCalled();
		} else {
			expect(search.mock.calls[0][1].limit).toBe(2);
			expect(search.mock.calls[0][1].filter.includes('userHost IS NULL')).toBe(visibility === 'local');
		}
	});

	test('fanout timeline は verifiedRemoteAp を匿名フィルタの対象外として扱う', async () => {
		const notes = [{ id: 'note' }];
		const filterVisibleNotes = vi.fn(async (input: any[]) => input.slice(0, 0));
		const service = makeService(FanoutTimelineEndpointService, {
			anonymousNoteVisibilityService: { filterVisibleNotes },
		});

		expect(await service.filterForAnonymous(notes, null, verifiedRemoteApViewer)).toBe(notes);
		expect(filterVisibleNotes).not.toHaveBeenCalled();

		expect(await service.filterForAnonymous(notes, null, unsignedRemoteApViewer)).toEqual([]);
		expect(filterVisibleNotes).toHaveBeenCalledWith(notes);
	});

	test('pack用のpoll取得は削除競争でpollが消えていてもundefinedを返す', async () => {
		const service = makeService(NoteEntityService, {
			pollsRepository: { findOneBy: async () => null },
		});
		expect(await service.populatePoll({ id: 'note' }, null)).toBeUndefined();
	});

	test('fanout redis path は verifiedRemoteAp をUGC floorの匿名制限から外す', async () => {
		const note = {
			id: 'note', userId: 'author', userHost: 'remote.example', user: { isSuspended: false },
			renoteId: null, renoteUserId: null, renote: null, replyId: null, replyUserId: null, reply: null,
			fileIds: [], visibility: 'public', localOnly: false,
		};
		const makeQuery = () => {
			const query: any = {
				where: () => query,
				innerJoinAndSelect: () => query,
				leftJoinAndSelect: () => query,
				getMany: async () => [note],
			};
			return query;
		};
		const service = makeService(FanoutTimelineEndpointService, {
			notesRepository: { createQueryBuilder: () => makeQuery() },
			meta: { ugcVisibilityForVisitor: 'local', blockedHosts: [] },
			fanoutTimelineService: { getMulti: async () => [[note.id]] },
			utilityService: { isBlockedHost: () => false },
			anonymousNoteVisibilityService: { filterVisibleNotes: async (notes: any[]) => notes },
		});
		const options = {
			sinceId: null,
			untilId: null,
			limit: 1,
			allowPartial: false,
			me: null,
			useDbFallback: false,
			redisTimelines: ['userTimeline:author'],
			excludePureRenotes: false,
			dbFallback: async () => [],
		};

		expect(await service.getMiNotes({ ...options, viewer: verifiedRemoteApViewer } as any)).toEqual([note]);
		expect(await service.getMiNotes({ ...options, viewer: anonymousWebViewer } as any)).toEqual([]);
	});

	test('featured fills the limit with local notes when remote notes rank first', async () => {
		const rows = [{ id: '4', userHost: 'remote' }, { id: '3', userHost: 'remote' }, { id: '2', userHost: null }, { id: '1', userHost: null }];
		let ids: string[] = [];
		let local = false;
		const query: any = {
			where: (_: string, params: any) => { ids = params.noteIds; return query; },
			innerJoinAndSelect: () => query, leftJoinAndSelect: () => query,
			getMany: async () => rows.filter(n => ids.includes(n.id) && (!local || n.userHost == null)),
		};
		const endpoint = new FeaturedEndpoint({ createQueryBuilder: () => query } as any, {} as any,
			{ packMany: async (notes: any) => notes } as any, { getGlobalNotesRanking: async () => rows.map(n => n.id) } as any,
			{ generateBlockedHostQueryForNote: () => {}, generateSuspendedUserQueryForNote: () => {}, generateAnonymousNoteVisibilityQuery: () => { local = true; } } as any);
		expect(await endpoint.exec({ limit: 2 }, null, null)).toEqual(rows.slice(2));
	});

	test('featured fills the limit with later notes when leading notes are instance-blocked', async () => {
		const rows = [{ id: '4', userHost: 'blocked.example' }, { id: '3', userHost: 'blocked.example' }, { id: '2', userHost: null }, { id: '1', userHost: null }];
		let ids: string[] = [];
		const query: any = {
			where: (_: string, params: any) => { ids = params.noteIds; return query; },
			innerJoinAndSelect: () => query, leftJoinAndSelect: () => query,
			getMany: async () => rows.filter(n => ids.includes(n.id)),
		};
		const endpoint = new FeaturedEndpoint({ createQueryBuilder: () => query } as any, {
			userMutingsCache: { fetch: async () => new Set() },
			userBlockedCache: { fetch: async () => new Set() },
			userProfileCache: { fetch: async () => ({ blockedInstances: ['blocked.example'] }) },
		} as any,
		{ packMany: async (notes: any[]) => notes.filter(note => note.userHost !== 'blocked.example') } as any,
		{ getGlobalNotesRanking: async () => rows.map(n => n.id) } as any,
		{ generateBlockedHostQueryForNote: () => {}, generateSuspendedUserQueryForNote: () => {}, generateAnonymousNoteVisibilityQuery: () => {} } as any);
		expect(await endpoint.exec({ limit: 2 }, { id: 'me' } as any, null)).toEqual(rows.slice(2));
	});

	test('poll recommendations use visible-note offsets when leading notes are instance-blocked', async () => {
		const rows = [{ id: '4', userHost: 'blocked.example' }, { id: '3', userHost: 'blocked.example' }, { id: '2', userHost: null }, { id: '1', userHost: null }];
		const makeQuery = (): any => {
			const query: any = {
				where: () => query,
				andWhere: () => query,
				orderBy: () => query,
				limit: (value: number) => { query.limitValue = value; return query; },
				offset: (value: number) => { query.offsetValue = value; return query; },
				setParameters: () => query,
				getMany: async () => rows.slice(query.offsetValue ?? 0, (query.offsetValue ?? 0) + query.limitValue).map(note => ({ noteId: note.id })),
			};
			return query;
		};
		const subQuery = {
			select: () => subQuery,
			where: () => subQuery,
			getQuery: () => 'subquery',
			getParameters: () => ({}),
		};
		const packedInputs: any[][] = [];
		const endpoint = new PollRecommendationEndpoint(
			{ find: async () => rows } as any,
			{ createQueryBuilder: () => makeQuery() } as any,
			{ createQueryBuilder: () => subQuery } as any,
			{ createQueryBuilder: () => subQuery } as any,
			{ packMany: async (notes: any[]) => { packedInputs.push(notes); return notes.filter(note => note.userHost !== 'blocked.example'); } } as any,
			{ userProfileCache: { fetch: async () => ({ blockedInstances: ['blocked.example'] }) }, findUserById: async () => ({ makeNotesHiddenBefore: null, makeNotesFollowersOnlyBefore: null }) } as any,
			{ parse: () => ({ date: new Date() }) } as any,
		);

		expect(await endpoint.exec({ limit: 1, offset: 1, excludeChannels: true }, { id: 'me' } as any, null)).toEqual([rows[3]]);
		expect(packedInputs).toEqual([[rows[3]]]);
	});

	test('poll recommendations treat recursively blocked quotes as hidden without packing skipped notes', async () => {
		const nestedBlocked = { id: 'nested', userHost: 'blocked.example' };
		const middleQuote = { id: 'middle', userHost: null, renoteId: 'nested', renoteUserHost: null };
		const quote = { id: 'quote', userHost: null, renoteId: 'middle', renoteUserHost: null };
		const visibleNewer = { id: 'visible2', userHost: null };
		const visibleOlder = { id: 'visible1', userHost: null };
		const rows = [quote, visibleNewer, visibleOlder];
		const allNotes = [...rows, middleQuote, nestedBlocked];
		const makeQuery = (): any => {
			const query: any = {
				where: () => query,
				andWhere: () => query,
				orderBy: () => query,
				limit: (value: number) => { query.limitValue = value; return query; },
				offset: (value: number) => { query.offsetValue = value; return query; },
				setParameters: () => query,
				getMany: async () => rows.slice(query.offsetValue ?? 0, (query.offsetValue ?? 0) + query.limitValue).map(note => ({ noteId: note.id })),
			};
			return query;
		};
		const subQuery = {
			select: () => subQuery,
			where: () => subQuery,
			getQuery: () => 'subquery',
			getParameters: () => ({}),
		};
		const packedInputs: any[][] = [];
		const endpoint = new PollRecommendationEndpoint(
			{
				find: async (options: any) => {
					const ids = options.where.id.value as string[];
					return allNotes.filter(note => ids.includes(note.id));
				},
			} as any,
			{ createQueryBuilder: () => makeQuery() } as any,
			{ createQueryBuilder: () => subQuery } as any,
			{ createQueryBuilder: () => subQuery } as any,
			{ packMany: async (notes: any[]) => { packedInputs.push(notes); return notes; } } as any,
			{ userProfileCache: { fetch: async () => ({ blockedInstances: ['blocked.example'] }) }, findUserById: async () => ({ makeNotesHiddenBefore: null, makeNotesFollowersOnlyBefore: null }) } as any,
			{ parse: () => ({ date: new Date() }) } as any,
		);

		expect(await endpoint.exec({ limit: 1, offset: 1, excludeChannels: true }, { id: 'me' } as any, null)).toEqual([visibleOlder]);
		expect(packedInputs).toEqual([[visibleOlder]]);
	});

	test('poll recommendations ignore stored hosts when quote and reply targets are deleted', async () => {
		const poll = {
			id: 'poll',
			userHost: null,
			renoteId: 'deletedQuote',
			renoteUserHost: 'blocked.example',
			replyId: 'deletedReply',
			replyUserHost: 'blocked.example',
		};
		const rows = [poll];
		const makeQuery = (): any => {
			const query: any = {
				where: () => query,
				andWhere: () => query,
				orderBy: () => query,
				limit: (value: number) => { query.limitValue = value; return query; },
				offset: (value: number) => { query.offsetValue = value; return query; },
				setParameters: () => query,
				getMany: async () => rows.slice(query.offsetValue ?? 0, (query.offsetValue ?? 0) + query.limitValue).map(note => ({ noteId: note.id })),
			};
			return query;
		};
		const subQuery = {
			select: () => subQuery,
			where: () => subQuery,
			getQuery: () => 'subquery',
			getParameters: () => ({}),
		};
		const endpoint = new PollRecommendationEndpoint(
			{
				find: async (options: any) => {
					const ids = options.where.id.value as string[];
					return rows.filter(note => ids.includes(note.id));
				},
			} as any,
			{ createQueryBuilder: () => makeQuery() } as any,
			{ createQueryBuilder: () => subQuery } as any,
			{ createQueryBuilder: () => subQuery } as any,
			{ packMany: async (notes: any[]) => notes } as any,
			{ userProfileCache: { fetch: async () => ({ blockedInstances: ['blocked.example'] }) }, findUserById: async () => ({ makeNotesHiddenBefore: null, makeNotesFollowersOnlyBefore: null }) } as any,
			{ parse: () => ({ date: new Date() }) } as any,
		);

		expect(await endpoint.exec({ limit: 1, offset: 0, excludeChannels: true }, { id: 'me' } as any, null)).toEqual([poll]);
	});

	test('poll recommendations hide notes when existing quote or reply targets are instance-blocked', async () => {
		const blockedQuoteTarget = { id: 'quoteTarget', userHost: 'blocked.example' };
		const blockedReplyTarget = { id: 'replyTarget', userHost: 'blocked.example' };
		const quotePoll = { id: 'quotePoll', userHost: null, renoteId: 'quoteTarget', renoteUserHost: 'blocked.example' };
		const replyPoll = { id: 'replyPoll', userHost: null, replyId: 'replyTarget', replyUserHost: 'blocked.example' };
		const visible = { id: 'visible', userHost: null };
		const rows = [quotePoll, replyPoll, visible];
		const allNotes = [...rows, blockedQuoteTarget, blockedReplyTarget];
		const makeQuery = (): any => {
			const query: any = {
				where: () => query,
				andWhere: () => query,
				orderBy: () => query,
				limit: (value: number) => { query.limitValue = value; return query; },
				offset: (value: number) => { query.offsetValue = value; return query; },
				setParameters: () => query,
				getMany: async () => rows.slice(query.offsetValue ?? 0, (query.offsetValue ?? 0) + query.limitValue).map(note => ({ noteId: note.id })),
			};
			return query;
		};
		const subQuery = {
			select: () => subQuery,
			where: () => subQuery,
			getQuery: () => 'subquery',
			getParameters: () => ({}),
		};
		const endpoint = new PollRecommendationEndpoint(
			{
				find: async (options: any) => {
					const ids = options.where.id.value as string[];
					return allNotes.filter(note => ids.includes(note.id));
				},
			} as any,
			{ createQueryBuilder: () => makeQuery() } as any,
			{ createQueryBuilder: () => subQuery } as any,
			{ createQueryBuilder: () => subQuery } as any,
			{ packMany: async (notes: any[]) => notes } as any,
			{ userProfileCache: { fetch: async () => ({ blockedInstances: ['blocked.example'] }) }, findUserById: async () => ({ makeNotesHiddenBefore: null, makeNotesFollowersOnlyBefore: null }) } as any,
			{ parse: () => ({ date: new Date() }) } as any,
		);

		expect(await endpoint.exec({ limit: 2, offset: 0, excludeChannels: true }, { id: 'me' } as any, null)).toEqual([visible]);
	});

	test.each(['public', 'home'])('feeds hide old %s notes demoted to followers-only', async visibility => {
		const service = makeService(FeedService, {
			config: { url: 'https://local.example', host: 'local.example' },
			userProfilesRepository: { findOneByOrFail: async () => ({ followingVisibility: 'public', followersVisibility: 'public' }) },
			notesRepository: { find: async () => [
				{ id: 'old', visibility, fileIds: [] }, { id: 'new', visibility, fileIds: [] },
			] },
			userEntityService: { getIdenticonUrl: () => undefined },
			idService: {
				parse: (id: string) => ({ date: new Date(id === 'old' ? 1000 : 10000) }),
				genMinimum: () => 'threshold',
			},
		});
		const feed = await service.packFeed({ id: 'user', username: 'user', makeNotesFollowersOnlyBefore: 5 });
		expect(feed.items.map((item: any) => item.link)).toEqual(['https://local.example/notes/new']);
	});

	test('feeds exclude hidden public visibilities before limiting', async () => {
		let requestedVisibilities: string[] = [];
		const service = makeService(FeedService, {
			config: { url: 'https://local.example', host: 'local.example' },
			userProfilesRepository: { findOneByOrFail: async () => ({ followingVisibility: 'public', followersVisibility: 'public', hidePublicNotes: true, hideHomeNotes: false }) },
			notesRepository: { find: async (options: any) => {
				requestedVisibilities = options.where.visibility.value;
				return [];
			} },
			userEntityService: { getIdenticonUrl: () => undefined },
			idService: { parse: () => ({ date: new Date() }) },
		});
		await service.packFeed({ id: 'user', username: 'user', makeNotesHiddenBefore: null, makeNotesFollowersOnlyBefore: null });
		expect(requestedVisibilities).toEqual(['home']);
	});

	test('an existing role subscription stops delivering after the role becomes private', async () => {
		let isPublic = true;
		const send = vi.fn();
		const service = makeService(RoleTimelineChannel, {
			rolesRepository: { exists: async ({ where }: any) => isPublic && where.isPublic && where.isExplorable },
			roleservice: { isExplorable: async () => true }, connection: { user: null },
			subscriber: { on: () => {}, off: () => {} },
			isNoteMutedOrBlocked: () => false, noteStreamingHidingService: { filter: async (note: any) => note },
			noteEntityService: { withMyRenoteReaction: async (note: any) => note },
		});
		Object.defineProperty(service, 'send', { value: send });
		expect(await service.init({ roleId: 'role' })).toBe(true);
		const event = { type: 'note', body: { visibility: 'public', user: {} } };
		await service.onEvent(event);
		expect(send).toHaveBeenCalledTimes(1);
		isPublic = false;
		await service.onEvent(event);
		expect(send).toHaveBeenCalledTimes(1);
	});
});

describe('reaction diff visitor visibility', () => {
	test.each(['none', 'local', 'all'])('applies %s only to visitors and retains note visibility checks', async visibility => {
		const notes = [
			{ id: 'local', userId: 'local-author', userHost: null, visibility: 'public', localOnly: false, reactions: {} },
			{ id: 'remote', userId: 'remote-author', userHost: 'remote.example', visibility: 'public', localOnly: false, reactions: {} },
			{ id: 'private', userId: 'local-author', userHost: null, visibility: 'public', localOnly: false, reactions: {} },
		];
		const service = makeService(NoteEntityService, {
			meta: { ugcVisibilityForVisitor: visibility }, notesRepository: { find: async () => notes },
			userProfilesRepository: { findBy: async () => [
				{ userId: 'local-author', hidePublicNotes: false, hideHomeNotes: false, hideLocalOnlyNotes: false },
				{ userId: 'remote-author', hidePublicNotes: false, hideHomeNotes: false, hideLocalOnlyNotes: false },
			] },
			isVisibleForMe: vi.fn(async (note: any) => note.id !== 'private'),
			reactionService: { convertLegacyReactions: (value: any) => value },
			reactionsBufferingService: { mergeReactions: (value: any) => value },
			customEmojiService: { populateEmojis: async () => [] },
			idService: { parse: () => ({ date: new Date() }) },
			roleService: { isAdministrator: async () => false },
			cacheService: {
				findUserById: async (userId: string) => ({
					host: userId === 'remote-author' ? 'remote.example' : null,
					requireSigninToViewContents: false,
					makeNotesHiddenBefore: null,
					makeNotesFollowersOnlyBefore: null,
				}),
				userProfileCache: { fetch: async () => ({}) },
			},
		});
		expect((await service.fetchDiffs(notes.map(n => n.id))).map((n: any) => n.id))
			.toEqual(visibility === 'none' ? [] : visibility === 'local' ? ['local'] : ['local', 'remote']);
		expect(service.isVisibleForMe).toHaveBeenCalledTimes(visibility === 'none' ? 0 : visibility === 'local' ? 2 : 3);
		expect((await service.fetchDiffs(notes.map(n => n.id), 'viewer')).map((n: any) => n.id)).toEqual(['local', 'remote']);
	});

	const makeGateService = (author: any, profile: any, visibility: any, userId = 'author', createdAt = new Date(), isAdmin = false) => {
		const note = { id: 'n1', userId, userHost: null, visibility, localOnly: false, reactions: {} };
		const seen: any[] = [];
		const service = makeService(NoteEntityService, {
			meta: { ugcVisibilityForVisitor: 'all' }, notesRepository: { find: async () => [note] },
			userProfilesRepository: { findBy: async () => [{
				userId,
				hidePublicNotes: false,
				hideHomeNotes: false,
				hideLocalOnlyNotes: false,
				...profile,
			}] },
			isVisibleForMe: vi.fn(async (n: any) => { seen.push(n); return true; }),
			reactionService: { convertLegacyReactions: (value: any) => value },
			reactionsBufferingService: { mergeReactions: (value: any) => value },
			customEmojiService: { populateEmojis: async () => [] },
			idService: { parse: () => ({ date: createdAt }) },
			roleService: { isAdministrator: async () => isAdmin },
			cacheService: { findUserById: async () => author, userProfileCache: { fetch: async () => profile } },
		});
		return { service, seen };
	};

	test('requireSigninToViewContents hides reaction diffs from visitors but not signed-in callers', async () => {
		const { service } = makeGateService({ requireSigninToViewContents: true }, {}, 'public');
		expect((await service.fetchDiffs(['n1'])).map((n: any) => n.id)).toEqual([]);
		expect((await service.fetchDiffs(['n1'], 'viewer')).map((n: any) => n.id)).toEqual(['n1']);
	});

	test.each([['public', 'hidePublicNotes'], ['home', 'hideHomeNotes']] as const)('profile %s notes omit diff entries for visitors', async (visibility, flag) => {
		const { service } = makeGateService({ requireSigninToViewContents: false }, { [flag]: true }, visibility);
		expect((await service.fetchDiffs(['n1'])).map((n: any) => n.id)).toEqual([]);
		expect((await service.fetchDiffs(['n1'], 'viewer')).map((n: any) => n.id)).toEqual(['n1']);
	});

	test('makeNotesHiddenBefore notes omit diff entries for visitors', async () => {
		const { service } = makeGateService({ makeNotesHiddenBefore: -1 }, {}, 'public', 'author', new Date(Date.now() - 10000));
		expect((await service.fetchDiffs(['n1'])).map((n: any) => n.id)).toEqual([]);
		expect((await service.fetchDiffs(['n1'], 'viewer')).map((n: any) => n.id)).toEqual(['n1']);
		expect((await service.fetchDiffs(['n1'], 'author')).map((n: any) => n.id)).toEqual(['n1']);
	});

	test('makeNotesFollowersOnlyBefore demotes public/home notes to followers for diff gating', async () => {
		const { service, seen } = makeGateService({ makeNotesFollowersOnlyBefore: -1 }, {}, 'public', 'author', new Date(Date.now() - 10000));
		expect((await service.fetchDiffs(['n1'], 'viewer')).map((n: any) => n.id)).toEqual(['n1']);
		expect(seen[0].visibility).toBe('followers');
	});
	test('admins are exempt from reaction diff privacy gates, mirroring shouldHideNote', async () => {
		const { service } = makeGateService({ makeNotesHiddenBefore: -1, requireSigninToViewContents: true }, {}, 'public', 'author', new Date(Date.now() - 10000), true);
		expect((await service.fetchDiffs(['n1'], 'admin')).map((n: any) => n.id)).toEqual(['n1']);
	});

	test('匿名可視ノート走査は可視ノートが0件でもリクエスト内の走査量を制限する', async () => {
		const notes = Array.from({ length: TIMELINE_SCAN_BUDGET + 100 }, (_, i) => ({
			id: String(i).padStart(8, '0'),
		}));
		let fetched = 0;
		let fetchCalls = 0;
		const service = makeService(AnonymousNoteVisibilityService, {
			meta: { ugcVisibilityForVisitor: 'none' },
		});

		const result = await service.scanVisibleNotes({
			limit: 10,
			me: null,
			fetchBatch: async (window: TimelineScanBatchWindow) => {
				fetchCalls++;
				const batch = notes.slice(fetched, fetched + window.limit);
				fetched += batch.length;
				return batch;
			},
		});

		expect(result).toEqual([]);
		expect(fetched).toBe(TIMELINE_SCAN_BUDGET);
		expect(fetchCalls).toBe(TIMELINE_SCAN_BUDGET / 20);
	});
});
