/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const anonymousAccessGroups = ['stats', 'federation', 'notes', 'users', 'userContents', 'discovery'] as const;
export type AnonymousAccessGroupKey = (typeof anonymousAccessGroups)[number];

export const anonymousAccessContentKinds = [
	'serverStats',
	'federation',
	'note',
	'user',
	'hashtag',
	'page',
	'clip',
	'channel',
	'flash',
	'gallery',
	'userList',
	'game',
	'role',
] as const;
export type AnonymousAccessContentKind = (typeof anonymousAccessContentKinds)[number];

export const anonymousAccessSurfaces = ['rest', 'stream', 'ssr', 'embed', 'feed', 'activityPub'] as const;
export type AnonymousAccessSurface = (typeof anonymousAccessSurfaces)[number];

export type AnonymousAccessDeny =
	| { type: 'emptyArray' }
	| { type: 'null' }
	| { type: 'apiError'; error: string }
	| { type: 'custom' };

export type AnonymousAccessManagedDeny = Exclude<AnonymousAccessDeny, { type: 'custom' }>;

export type AnonymousAccessUsage = {
	endpoint: string;
	deny: AnonymousAccessDeny;
	surfaces: readonly AnonymousAccessSurface[];
};

export type AnonymousAccessSetting = {
	key: string;
	group: AnonymousAccessGroupKey;
	contentKind: AnonymousAccessContentKind;
	usages: readonly AnonymousAccessUsage[];
};

const rest = ['rest'] as const;
const emptyArray = { type: 'emptyArray' } as const;
const custom = { type: 'custom' } as const;
const nullResponse = { type: 'null' } as const;
const apiError = (error: string) => ({ type: 'apiError', error }) as const;

const usage = (endpoint: string, deny: AnonymousAccessDeny): AnonymousAccessUsage => ({
	endpoint,
	deny,
	surfaces: rest,
});

const setting = <K extends string>(
	key: K,
	group: AnonymousAccessGroupKey,
	contentKind: AnonymousAccessContentKind,
	usages: readonly AnonymousAccessUsage[],
): AnonymousAccessSetting & { key: K } => ({ key, group, contentKind, usages });

const entries = [
	setting('allowAnonymousStats', 'stats', 'serverStats', [
		usage('stats', custom),
		usage('retention', emptyArray),
	]),
	setting('allowAnonymousOnlineUsersCount', 'stats', 'serverStats', [usage('get-online-users-count', custom)]),
	setting('allowAnonymousChartActiveUsers', 'stats', 'serverStats', [usage('charts/active-users', custom)]),
	setting('allowAnonymousChartApRequest', 'stats', 'serverStats', [usage('charts/ap-request', custom)]),
	setting('allowAnonymousChartDrive', 'stats', 'serverStats', [usage('charts/drive', custom)]),
	setting('allowAnonymousChartFederation', 'stats', 'serverStats', [usage('charts/federation', custom)]),
	setting('allowAnonymousChartInstance', 'stats', 'serverStats', [usage('charts/instance', custom)]),
	setting('allowAnonymousChartNotes', 'stats', 'serverStats', [usage('charts/notes', custom)]),
	setting('allowAnonymousChartUsers', 'stats', 'serverStats', [usage('charts/users', custom)]),
	setting('allowAnonymousFederationUsers', 'federation', 'federation', [usage('federation/users', emptyArray)]),
	setting('allowAnonymousFederationInstances', 'federation', 'federation', [usage('federation/instances', emptyArray)]),
	setting('allowAnonymousFederationStats', 'federation', 'federation', [usage('federation/stats', custom)]),
	setting('allowAnonymousShowInstance', 'federation', 'federation', [usage('federation/show-instance', nullResponse)]),
	setting('allowAnonymousReplies', 'notes', 'note', [
		usage('notes/replies', emptyArray),
		usage('notes/children', emptyArray),
	]),
	setting('allowAnonymousRenotes', 'notes', 'note', [usage('notes/renotes', emptyArray)]),
	setting('allowAnonymousQuotes', 'notes', 'note', [usage('notes/quotes', emptyArray)]),
	setting('allowAnonymousFeatured', 'notes', 'note', [usage('notes/featured', emptyArray)]),
	setting('allowAnonymousLocalTimeline', 'notes', 'note', [
		usage('notes/local-timeline', emptyArray),
		usage('notes/global-timeline', custom),
	]),
	setting('allowAnonymousReactions', 'notes', 'note', [usage('notes/reactions', emptyArray)]),
	setting('allowAnonymousNotes', 'notes', 'note', [usage('notes', emptyArray)]),
	setting('allowAnonymousGlobalTimeline', 'notes', 'note', [usage('notes/global-timeline', emptyArray)]),
	setting('allowAnonymousUserNotes', 'notes', 'note', [usage('users/notes', emptyArray)]),
	setting('allowAnonymousNoteSearch', 'notes', 'note', [usage('notes/search', emptyArray)]),
	setting('allowAnonymousNoteSearchByTag', 'notes', 'note', [usage('notes/search-by-tag', emptyArray)]),
	setting('allowAnonymousNoteConversation', 'notes', 'note', [usage('notes/conversation', emptyArray)]),
	setting('allowAnonymousNoteClips', 'notes', 'note', [usage('notes/clips', emptyArray)]),
	setting('allowAnonymousUserShow', 'users', 'user', [usage('users/show', custom)]),
	setting('allowAnonymousUserSearch', 'users', 'user', [usage('users/search', emptyArray)]),
	setting('allowAnonymousUserSearchByUsernameAndHost', 'users', 'user', [usage('users/search-by-username-and-host', emptyArray)]),
	setting('allowAnonymousPinnedUsers', 'users', 'user', [usage('pinned-users', emptyArray)]),
	setting('allowAnonymousHashtagSearch', 'discovery', 'hashtag', [usage('hashtags/search', emptyArray)]),
	setting('allowAnonymousHashtagShow', 'discovery', 'hashtag', [usage('hashtags/show', apiError('noSuchHashtag'))]),
	setting('allowAnonymousHashtagTrend', 'discovery', 'hashtag', [usage('hashtags/trend', emptyArray)]),
	setting('allowAnonymousHashtagUsers', 'discovery', 'hashtag', [usage('hashtags/users', emptyArray)]),
	setting('allowAnonymousHashtagList', 'discovery', 'hashtag', [usage('hashtags/list', emptyArray)]),
	setting('allowAnonymousPagesShow', 'userContents', 'page', [usage('pages/show', apiError('noSuchPage'))]),
	setting('allowAnonymousPagesFeatured', 'userContents', 'page', [usage('pages/featured', emptyArray)]),
	setting('allowAnonymousClipsShow', 'userContents', 'clip', [usage('clips/show', apiError('noSuchClip'))]),
	setting('allowAnonymousClipsNotes', 'userContents', 'clip', [usage('clips/notes', apiError('noSuchClip'))]),
	setting('allowAnonymousChannelsShow', 'userContents', 'channel', [usage('channels/show', apiError('noSuchChannel'))]),
	setting('allowAnonymousChannelsSearch', 'userContents', 'channel', [usage('channels/search', emptyArray)]),
	setting('allowAnonymousChannelsFeatured', 'userContents', 'channel', [usage('channels/featured', emptyArray)]),
	setting('allowAnonymousFlashShow', 'userContents', 'flash', [usage('flash/show', apiError('noSuchFlash'))]),
	setting('allowAnonymousFlashSearch', 'userContents', 'flash', [usage('flash/search', emptyArray)]),
	setting('allowAnonymousGalleryPostsShow', 'userContents', 'gallery', [usage('gallery/posts/show', apiError('noSuchPost'))]),
	setting('allowAnonymousUserListsShow', 'userContents', 'userList', [usage('users/lists/show', apiError('noSuchList'))]),
	setting('allowAnonymousUserListMemberships', 'userContents', 'userList', [usage('users/lists/get-memberships', emptyArray)]),
	setting('allowAnonymousFrequentlyRepliedUsers', 'users', 'user', [usage('users/get-frequently-replied-users', emptyArray)]),
	setting('allowAnonymousReversiGames', 'discovery', 'game', [usage('reversi/games', emptyArray)]),
	setting('allowAnonymousReversiShowGame', 'discovery', 'game', [usage('reversi/show-game', apiError('noSuchGame'))]),
	setting('allowAnonymousBubbleGameRanking', 'discovery', 'game', [usage('bubble-game/ranking', emptyArray)]),
	setting('allowAnonymousRoleShow', 'users', 'role', [usage('roles/show', apiError('noSuchRole'))]),
	setting('allowAnonymousRoleUsers', 'users', 'role', [usage('roles/users', emptyArray)]),
] as const satisfies readonly AnonymousAccessSetting[];

export type AnonymousAccessFlagKey = (typeof entries)[number]['key'];
export type AnonymousAccessFlagValues = Record<AnonymousAccessFlagKey, boolean>;

export const anonymousAccessSettingsRegistry = {
	defaultValue: false,
	entries,
	keys: entries.map(entry => entry.key) as AnonymousAccessFlagKey[],
} as const;

export function getAnonymousAccessSetting(key: AnonymousAccessFlagKey): (typeof entries)[number] {
	const entry = entries.find(entry => entry.key === key);
	if (entry == null) throw new Error(`unknown anonymous access flag: ${key}`);
	return entry;
}

export function getAnonymousAccessUsage(endpoint: string): {
	setting: (typeof entries)[number];
	usage: AnonymousAccessUsage;
} | null {
	for (const setting of entries) {
		const usage = setting.usages.find(usage => usage.endpoint === endpoint);
		if (usage != null) return { setting, usage };
	}
	return null;
}

export function getAnonymousAccessSettingMetadata(): {
	key: AnonymousAccessFlagKey;
	group: AnonymousAccessGroupKey;
	contentKind: AnonymousAccessContentKind;
	endpoints: string[];
	surfaces: AnonymousAccessSurface[];
}[] {
	return entries.map(entry => ({
		key: entry.key,
		group: entry.group,
		contentKind: entry.contentKind,
		endpoints: entry.usages.map(usage => usage.endpoint),
		surfaces: [...new Set(entry.usages.flatMap(usage => usage.surfaces))],
	}));
}

export const anonymousAccessSettingMetadataSchema = {
	type: 'array',
	optional: false,
	nullable: false,
	items: {
		type: 'object',
		optional: false,
		nullable: false,
		properties: {
			key: { type: 'string', optional: false, nullable: false, enum: anonymousAccessSettingsRegistry.keys },
			group: { type: 'string', optional: false, nullable: false, enum: anonymousAccessGroups },
			contentKind: { type: 'string', optional: false, nullable: false, enum: anonymousAccessContentKinds },
			endpoints: {
				type: 'array',
				optional: false,
				nullable: false,
				items: { type: 'string', optional: false, nullable: false },
			},
			surfaces: {
				type: 'array',
				optional: false,
				nullable: false,
				items: { type: 'string', optional: false, nullable: false, enum: anonymousAccessSurfaces },
			},
		},
	},
} as const;

type AnonymousAccessFlagParamSchema = {
	type: 'boolean';
};

type AnonymousAccessFlagResponseSchema = {
	type: 'boolean';
	optional: false;
	nullable: false;
};

export const anonymousAccessFlagParamSchemas = Object.fromEntries(
	anonymousAccessSettingsRegistry.keys.map((key) => [key, { type: 'boolean' }]),
) as Record<AnonymousAccessFlagKey, AnonymousAccessFlagParamSchema>;

export const anonymousAccessFlagResponseSchemas = Object.fromEntries(
	anonymousAccessSettingsRegistry.keys.map((key) => [key, {
		type: 'boolean',
		optional: false,
		nullable: false,
	}]),
) as Record<AnonymousAccessFlagKey, AnonymousAccessFlagResponseSchema>;

export function extractAnonymousAccessFlagValues(source: Readonly<AnonymousAccessFlagValues>): AnonymousAccessFlagValues {
	return Object.fromEntries(
		anonymousAccessSettingsRegistry.keys.map((key) => [key, source[key]]),
	) as AnonymousAccessFlagValues;
}

export function applyAnonymousAccessFlagUpdates(
	target: Partial<AnonymousAccessFlagValues>,
	source: Readonly<Partial<AnonymousAccessFlagValues>>,
): void {
	for (const key of anonymousAccessSettingsRegistry.keys) {
		const value = source[key];
		if (value !== undefined) {
			target[key] = value;
		}
	}
}
