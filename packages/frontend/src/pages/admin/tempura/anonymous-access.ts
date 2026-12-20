/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';

type AdminMetaResponse = Misskey.Endpoints['admin/meta']['res'];

export type AnonymousAccessFlagKey = Extract<keyof AdminMetaResponse, `allowAnonymous${string}`>;

export const anonymousAccessGroupKeys = ['stats', 'federation', 'notes', 'users'] as const;
export type AnonymousAccessGroupKey = (typeof anonymousAccessGroupKeys)[number];

// admin/meta のレスポンス型からキーを引くことで、backend 側にフラグが増えた時は
// ここへの表示グループ追加を TypeScript が要求する。キー順は管理画面の表示順でもある。
export const anonymousAccessFlagDefs = {
	allowAnonymousStats: { group: 'stats' },
	allowAnonymousOnlineUsersCount: { group: 'stats' },
	allowAnonymousChartActiveUsers: { group: 'stats' },
	allowAnonymousChartApRequest: { group: 'stats' },
	allowAnonymousChartDrive: { group: 'stats' },
	allowAnonymousChartFederation: { group: 'stats' },
	allowAnonymousChartInstance: { group: 'stats' },
	allowAnonymousChartNotes: { group: 'stats' },
	allowAnonymousChartUsers: { group: 'stats' },
	allowAnonymousFederationUsers: { group: 'federation' },
	allowAnonymousFederationInstances: { group: 'federation' },
	allowAnonymousFederationStats: { group: 'federation' },
	allowAnonymousShowInstance: { group: 'federation' },
	allowAnonymousReplies: { group: 'notes' },
	allowAnonymousRenotes: { group: 'notes' },
	allowAnonymousQuotes: { group: 'notes' },
	allowAnonymousFeatured: { group: 'notes' },
	allowAnonymousLocalTimeline: { group: 'notes' },
	allowAnonymousReactions: { group: 'notes' },
	allowAnonymousNotes: { group: 'notes' },
	allowAnonymousGlobalTimeline: { group: 'notes' },
	allowAnonymousUserNotes: { group: 'notes' },
	allowAnonymousNoteSearch: { group: 'notes' },
	allowAnonymousNoteSearchByTag: { group: 'notes' },
	allowAnonymousNoteConversation: { group: 'notes' },
	allowAnonymousNoteClips: { group: 'notes' },
	allowAnonymousUserShow: { group: 'users' },
	allowAnonymousUserSearch: { group: 'users' },
	allowAnonymousUserSearchByUsernameAndHost: { group: 'users' },
	allowAnonymousPinnedUsers: { group: 'users' },
} as const satisfies Record<AnonymousAccessFlagKey, { group: AnonymousAccessGroupKey }>;
