/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { $i } from '@/i.js';
import { instance } from '@/instance.js';
import { prefer } from '@/preferences.js';

export const basicTimelineTypes = [
	'home',
	'local',
	'social',
	'global',
] as const;

export type BasicTimelineType = typeof basicTimelineTypes[number];

export type CustomTimelineTriStateFilter = 'all' | 'exclude' | 'only';
export type CustomTimelineRenoteFilter = CustomTimelineTriStateFilter;
export type CustomTimelineReplyFilter = 'include' | 'exclude' | 'only';
export type CustomTimelineFileFilter = CustomTimelineTriStateFilter;

export type CustomTimeline = {
	id: string;
	name: string;
	useHome: boolean;
	useLocal: boolean;
	useSocial: boolean;
	useGlobal: boolean;
	listIds: string[];
	relayIds: string[];
	includeKeywords: string[];
	excludeKeywords: string[];
	userIds?: string[];
	renoteFilter?: CustomTimelineRenoteFilter;
	replyFilter?: CustomTimelineReplyFilter;
	fileFilter?: CustomTimelineFileFilter;
	localOnlyFilter?: CustomTimelineTriStateFilter;
	cwFilter?: CustomTimelineTriStateFilter;
	pollFilter?: CustomTimelineTriStateFilter;
	quoteFilter?: CustomTimelineTriStateFilter;
	channelFilter?: CustomTimelineTriStateFilter;
	visibilityFilter?: 'all' | 'public' | 'public_non_ltl' | 'home' | 'followers' | 'specified';
	withSensitive?: boolean;
	// 初期版のカスタムTLが保存していた項目。閲覧時は新しい三択条件へ読み替える。
	withRenotes?: boolean;
	withReplies?: boolean;
	onlyFiles?: boolean;
};

export type ResolvedCustomTimeline = CustomTimeline & {
	userIds: string[];
	renoteFilter: CustomTimelineRenoteFilter;
	replyFilter: CustomTimelineReplyFilter;
	fileFilter: CustomTimelineFileFilter;
	withSensitive: boolean;
};

export function customTimelineRenoteFilter(timeline: CustomTimeline | undefined): CustomTimelineRenoteFilter {
	return timeline?.renoteFilter ?? (timeline?.withRenotes === false ? 'exclude' : 'all');
}

export function customTimelineReplyFilter(timeline: CustomTimeline | undefined): CustomTimelineReplyFilter {
	return timeline?.replyFilter ?? (timeline?.withReplies === true ? 'include' : 'exclude');
}

export function customTimelineFileFilter(timeline: CustomTimeline | undefined): CustomTimelineFileFilter {
	return timeline?.fileFilter ?? (timeline?.onlyFiles === true ? 'only' : 'all');
}

export function normalizeCustomTimeline(timeline: CustomTimeline): ResolvedCustomTimeline {
	return {
		...timeline,
		userIds: timeline.userIds ?? [],
		renoteFilter: customTimelineRenoteFilter(timeline),
		replyFilter: customTimelineReplyFilter(timeline),
		fileFilter: customTimelineFileFilter(timeline),
		withSensitive: timeline.withSensitive ?? true,
	};
}

export function customTimelineHasSource(timeline: CustomTimeline): boolean {
	return timeline.useHome || timeline.useLocal || timeline.useSocial || timeline.useGlobal || timeline.listIds.length > 0 || timeline.relayIds.length > 0;
}

export function isBasicTimeline(timeline: string): timeline is BasicTimelineType {
	return basicTimelineTypes.includes(timeline as BasicTimelineType);
}

export function basicTimelineIconClass(timeline: BasicTimelineType): string {
	switch (timeline) {
		case 'home':
			return 'ti ti-home';
		case 'local':
			return 'ti ti-planet';
		case 'social':
			return 'ti ti-universe';
		case 'global':
			return 'ti ti-whirl';
	}
}

export function isAvailableBasicTimeline(timeline: BasicTimelineType | undefined | null): boolean {
	switch (timeline) {
		case 'home':
			return $i != null;
		case 'local':
			return ($i == null && instance.policies.ltlAvailable && !prefer.s.hideLocalTimeLine || ($i != null && $i.policies.ltlAvailable && !prefer.s.hideLocalTimeLine));
		case 'social':
			return $i != null && $i.policies.ltlAvailable && !prefer.s.hideSocialTimeLine;
		case 'global':
			return ($i == null && instance.policies.gtlAvailable && !prefer.s.hideGlobalTimeLine) || ($i != null && $i.policies.gtlAvailable && !prefer.s.hideGlobalTimeLine);
		default:
			return false;
	}
}

export function availableBasicTimelines(): BasicTimelineType[] {
	return basicTimelineTypes.filter(isAvailableBasicTimeline);
}

export function hasWithReplies(timeline: BasicTimelineType | undefined | null): boolean {
	return timeline === 'local' || timeline === 'social';
}
