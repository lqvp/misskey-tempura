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
	withRenotes: boolean;
	withReplies: boolean;
	onlyFiles: boolean;
};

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
