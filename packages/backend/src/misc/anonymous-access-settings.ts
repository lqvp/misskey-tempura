/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const anonymousAccessSettingsRegistry = {
	defaultValue: false,
	keys: [
		'allowAnonymousStats',
		'allowAnonymousOnlineUsersCount',
		'allowAnonymousChartActiveUsers',
		'allowAnonymousChartApRequest',
		'allowAnonymousChartDrive',
		'allowAnonymousChartFederation',
		'allowAnonymousChartInstance',
		'allowAnonymousChartNotes',
		'allowAnonymousChartUsers',
		'allowAnonymousFederationUsers',
		'allowAnonymousFederationStats',
		'allowAnonymousShowInstance',
		'allowAnonymousReplies',
		'allowAnonymousRenotes',
		'allowAnonymousQuotes',
		'allowAnonymousFederationInstances',
		'allowAnonymousFeatured',
		'allowAnonymousLocalTimeline',
		'allowAnonymousReactions',
		'allowAnonymousNotes',
		'allowAnonymousGlobalTimeline',
		'allowAnonymousUserNotes',
		'allowAnonymousNoteSearch',
		'allowAnonymousNoteSearchByTag',
		'allowAnonymousNoteConversation',
		'allowAnonymousNoteClips',
		'allowAnonymousUserShow',
		'allowAnonymousUserSearch',
		'allowAnonymousUserSearchByUsernameAndHost',
		'allowAnonymousPinnedUsers',
		'allowAnonymousHashtagSearch',
		'allowAnonymousHashtagShow',
		'allowAnonymousHashtagTrend',
		'allowAnonymousHashtagUsers',
		'allowAnonymousHashtagList',
		'allowAnonymousPagesShow',
		'allowAnonymousPagesFeatured',
		'allowAnonymousClipsShow',
		'allowAnonymousClipsNotes',
		'allowAnonymousChannelsShow',
		'allowAnonymousChannelsSearch',
		'allowAnonymousChannelsFeatured',
		'allowAnonymousFlashShow',
		'allowAnonymousFlashSearch',
		'allowAnonymousGalleryPostsShow',
		'allowAnonymousUserListsShow',
		'allowAnonymousUserListMemberships',
		'allowAnonymousFrequentlyRepliedUsers',
		'allowAnonymousReversiGames',
		'allowAnonymousReversiShowGame',
		'allowAnonymousBubbleGameRanking',
		'allowAnonymousRoleShow',
		'allowAnonymousRoleUsers',
	],
} as const;

export type AnonymousAccessFlagKey = (typeof anonymousAccessSettingsRegistry.keys)[number];
export type AnonymousAccessFlagValues = Record<AnonymousAccessFlagKey, boolean>;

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
