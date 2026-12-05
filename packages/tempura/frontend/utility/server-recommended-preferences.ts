/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { instance } from '@/instance.js';
import { prefer } from '@/preferences.js';
import type { PREF_DEF } from '@/preferences/def.js';
import { deepClone } from '@/utility/clone.js';
import { deepEqual } from '@/utility/deep-equal.js';

export type ServerRecommendedPreferenceValue = string | number | boolean | null;

type DefaultValue<T> = T extends (...args: any[]) => infer R ? R : T;
type PreferenceValue<K extends keyof typeof PREF_DEF> = DefaultValue<(typeof PREF_DEF)[K]['default']>;

export type ServerRecommendedPreferenceKey = {
	[K in keyof typeof PREF_DEF]: PreferenceValue<K> extends ServerRecommendedPreferenceValue ? K : never;
}[keyof typeof PREF_DEF];

export type ServerRecommendedPreferenceControl = 'switch' | 'select' | 'text' | 'textarea' | 'number';

export type ServerRecommendedPreferenceCatalogItem = {
	key: ServerRecommendedPreferenceKey;
	control: ServerRecommendedPreferenceControl;
	label: () => string;
	caption?: () => string;
	options?: readonly {
		value: ServerRecommendedPreferenceValue;
		label: () => string;
	}[];
	presetValue?: ServerRecommendedPreferenceValue;
	validate?: (value: ServerRecommendedPreferenceValue) => boolean;
	isApplicable?: (value: ServerRecommendedPreferenceValue) => boolean;
};

type RawServerRecommendedPreference = {
	key: string;
	value: ServerRecommendedPreferenceValue;
};

export type ValidServerRecommendedPreference = {
	key: ServerRecommendedPreferenceKey;
	value: ServerRecommendedPreferenceValue;
};

function defineCatalogItem(item: ServerRecommendedPreferenceCatalogItem): ServerRecommendedPreferenceCatalogItem {
	return item;
}

export const serverRecommendedPreferenceCatalog = [
	defineCatalogItem({
		key: 'hideLocalTimeLine',
		control: 'switch',
		label: () => i18n.ts.__TL_conf.hideLocalTimeLine,
		caption: () => i18n.ts.__TL_conf.hideLocalTimeLineDescription,
	}),
	defineCatalogItem({
		key: 'hideSocialTimeLine',
		control: 'switch',
		label: () => i18n.ts.__TL_conf.hideSocialTimeLine,
		caption: () => i18n.ts.__TL_conf.hideSocialTimeLineDescription,
	}),
	defineCatalogItem({
		key: 'hideGlobalTimeLine',
		control: 'switch',
		label: () => i18n.ts.__TL_conf.hideGlobalTimeLine,
		caption: () => i18n.ts.__TL_conf.hideGlobalTimeLineDescription,
	}),
	defineCatalogItem({
		key: 'hideLists',
		control: 'switch',
		label: () => i18n.ts.__TL_conf.hideLists,
		caption: () => i18n.ts.__TL_conf.hideListsDescription,
	}),
	defineCatalogItem({
		key: 'hideAntennas',
		control: 'switch',
		label: () => i18n.ts.__TL_conf.hideAntennas,
		caption: () => i18n.ts.__TL_conf.hideAntennasDescription,
	}),
	defineCatalogItem({
		key: 'hideChannel',
		control: 'switch',
		label: () => i18n.ts.__TL_conf.hideChannel,
		caption: () => i18n.ts.__TL_conf.hideChannelDescription,
	}),
	defineCatalogItem({
		key: 'enableViewedRenotes',
		control: 'switch',
		label: () => i18n.ts._enableViewedRenotes.title,
		caption: () => i18n.ts._enableViewedRenotes.caption,
		presetValue: true,
	}),
	defineCatalogItem({
		key: 'directRenote',
		control: 'switch',
		label: () => i18n.ts.directRenote,
		presetValue: true,
	}),
	defineCatalogItem({
		key: 'reactionChecksMuting',
		control: 'switch',
		label: () => i18n.ts._reactionChecksMuting.title,
		caption: () => i18n.ts._reactionChecksMuting.caption,
		presetValue: true,
	}),
	defineCatalogItem({
		key: 'anonymizeMutedUsers',
		control: 'switch',
		label: () => i18n.ts._anonymizeMutedUsers.title,
		caption: () => i18n.ts._anonymizeMutedUsers.caption,
		presetValue: true,
	}),
	defineCatalogItem({
		key: 'enableReactionConfirm',
		control: 'switch',
		label: () => i18n.ts.enableReactionConfirm,
		caption: () => i18n.ts.enableReactionConfirmDescription,
	}),
	defineCatalogItem({
		key: 'enableLikeConfirm',
		control: 'switch',
		label: () => i18n.ts.enableLikeConfirm,
		caption: () => i18n.ts.enableLikeConfirmDescription,
	}),
	defineCatalogItem({
		key: 'showInstanceTickerSoftwareName',
		control: 'switch',
		label: () => i18n.ts.showInstanceTickerSoftwareName,
		caption: () => i18n.ts.showInstanceTickerSoftwareNameDescription,
		presetValue: true,
	}),
	defineCatalogItem({
		key: 'showInstanceTickerVersion',
		control: 'switch',
		label: () => i18n.ts.showInstanceTickerVersion,
		caption: () => i18n.ts.showInstanceTickerVersionDescription,
		presetValue: true,
	}),
	defineCatalogItem({
		key: 'useTextAreaAutoSize',
		control: 'switch',
		label: () => i18n.ts.textAreaAutoResize,
		caption: () => i18n.ts.textAreaAutoResizeDescription,
		presetValue: true,
	}),
	defineCatalogItem({
		key: 'useGeminiLLMAPI',
		control: 'switch',
		label: () => i18n.ts._llm.useGeminiLLMAPI,
		caption: () => i18n.ts._llm.useGeminiLLMAPIDescription,
		presetValue: true,
		isApplicable: value => value !== true || (instance.serverOpenAIEnabled === true && $i?.policies.canUseGeminiLLMAPI === true),
	}),
	defineCatalogItem({
		key: 'useGeminiWithMedia',
		control: 'switch',
		label: () => i18n.ts._llm.useGeminiWithMedia,
		caption: () => i18n.ts._llm.useGeminiWithMediaDescription,
		presetValue: true,
	}),
	defineCatalogItem({
		key: 'tlDigestCwMode',
		control: 'select',
		label: () => i18n.ts._tlDigest.cwModeLabel,
		caption: () => i18n.ts._tlDigest.cwModeCaption,
		options: [
			{ value: 'cwOnly', label: () => i18n.ts._tlDigest.cwModeCwOnly },
			{ value: 'exclude', label: () => i18n.ts._tlDigest.cwModeExclude },
			{ value: 'include', label: () => i18n.ts._tlDigest.cwModeInclude },
		],
	}),
	defineCatalogItem({
		key: 'enableEarthquakeWarning',
		control: 'switch',
		label: () => i18n.ts._earthquakeWarning.enable,
		caption: () => i18n.ts._earthquakeWarning.enableCaption,
		presetValue: true,
	}),
	defineCatalogItem({
		key: 'earthquakeWarningIntensity',
		control: 'select',
		label: () => i18n.ts._earthquakeWarning.intensityThreshold,
		caption: () => i18n.ts._earthquakeWarning.intensityDescription,
		options: [
			{ value: '1', label: () => i18n.tsx._earthquakeWarning.shindo({ shindo: 1 }) },
			{ value: '2', label: () => i18n.tsx._earthquakeWarning.shindo({ shindo: 2 }) },
			{ value: '3', label: () => i18n.tsx._earthquakeWarning.shindo({ shindo: 3 }) },
			{ value: '4', label: () => i18n.tsx._earthquakeWarning.shindo({ shindo: 4 }) },
			{ value: '5-', label: () => i18n.tsx._earthquakeWarning.shindo({ shindo: '5-' }) },
			{ value: '5+', label: () => i18n.tsx._earthquakeWarning.shindo({ shindo: '5+' }) },
			{ value: '6-', label: () => i18n.tsx._earthquakeWarning.shindo({ shindo: '6-' }) },
			{ value: '6+', label: () => i18n.tsx._earthquakeWarning.shindo({ shindo: '6+' }) },
			{ value: '7', label: () => i18n.tsx._earthquakeWarning.shindo({ shindo: 7 }) },
		],
	}),
	defineCatalogItem({
		key: 'earthquakeWarningNotificationStyle',
		control: 'select',
		label: () => i18n.ts._earthquakeWarning.notificationStyle,
		caption: () => i18n.ts._earthquakeWarning.notificationStyleCaption,
		options: [
			{ value: 'simple', label: () => i18n.ts._earthquakeWarning.notificationStyleSimple },
			{ value: 'standard', label: () => i18n.ts._earthquakeWarning.notificationStyleStandard },
			{ value: 'detailed', label: () => i18n.ts._earthquakeWarning.notificationStyleDetailed },
		],
	}),
	defineCatalogItem({
		key: 'enableEarthquakeWarningTts',
		control: 'switch',
		label: () => i18n.ts._earthquakeWarning.enableTts,
		caption: () => i18n.ts._earthquakeWarning.enableTtsCaption,
	}),
	defineCatalogItem({
		key: 'enableTsunamiWarning',
		control: 'switch',
		label: () => i18n.ts._earthquakeWarning.tsunamiWarning,
		caption: () => i18n.ts._earthquakeWarning.tsunamiWarningCaption,
		presetValue: true,
	}),
	defineCatalogItem({
		key: 'enableEarthquakeInfoNotification',
		control: 'switch',
		label: () => i18n.ts._earthquakeWarning.earthquakeInfoNotification,
		caption: () => i18n.ts._earthquakeWarning.earthquakeInfoNotificationCaption,
	}),
	defineCatalogItem({
		key: 'useNoteVisibilityColoring',
		control: 'switch',
		label: () => i18n.ts.noteVisibilityColoring,
		caption: () => i18n.ts.noteVisibilityColoringDescription,
		presetValue: true,
	}),
	defineCatalogItem({
		key: 'defaultFxTwitterEmbedProvider',
		control: 'text',
		label: () => i18n.ts.defaultFxTwitterEmbedProvider,
		caption: () => i18n.ts.defaultFxTwitterEmbedProviderDescription,
	}),
	defineCatalogItem({
		key: 'widgetDrawerDirection',
		control: 'select',
		label: () => i18n.ts.widgetDrawerDirection,
		caption: () => i18n.ts.widgetDrawerDirectionDescription,
		options: [
			{ value: 'left', label: () => i18n.ts._widgetDrawerDirection.left },
			{ value: 'right', label: () => i18n.ts._widgetDrawerDirection.right },
		],
	}),
	defineCatalogItem({
		key: 'chooseFileFrom',
		control: 'select',
		label: () => i18n.ts.chooseFileFrom,
		caption: () => i18n.ts.chooseFileFromDescription,
		options: [
			{ value: 'new', label: () => i18n.ts._chooseFileFrom.new },
			{ value: 'old', label: () => i18n.ts._chooseFileFrom.old },
		],
	}),
	defineCatalogItem({
		key: 'defaultNoteVisibility',
		control: 'select',
		label: () => i18n.ts.defaultNoteVisibility,
		options: [
			{ value: 'public', label: () => i18n.ts._visibility.public },
			{ value: 'home', label: () => i18n.ts._visibility.home },
			{ value: 'followers', label: () => i18n.ts._visibility.followers },
			{ value: 'specified', label: () => i18n.ts._visibility.specified },
			{ value: 'public_non_ltl', label: () => i18n.ts._visibility.public_non_ltl },
		],
		isApplicable: value => value !== 'public_non_ltl' || $i?.policies.canPublicNonLtlNote === true,
	}),
	defineCatalogItem({
		key: 'defaultNoteLocalOnly',
		control: 'switch',
		label: () => i18n.ts._visibility.disableFederation,
	}),
	defineCatalogItem({
		key: 'rememberNoteVisibility',
		control: 'switch',
		label: () => i18n.ts.rememberNoteVisibility,
	}),
	defineCatalogItem({
		key: 'collapseRenotes',
		control: 'switch',
		label: () => i18n.ts.collapseRenotes,
	}),
	defineCatalogItem({
		key: 'highlightSensitiveMedia',
		control: 'switch',
		label: () => i18n.ts.highlightSensitiveMedia,
	}),
	defineCatalogItem({
		key: 'enableQuickAddMfmFunction',
		control: 'switch',
		label: () => i18n.ts.enableQuickAddMfmFunction,
	}),
	defineCatalogItem({
		key: 'instanceTicker',
		control: 'select',
		label: () => i18n.ts.instanceTicker,
		options: [
			{ value: 'none', label: () => i18n.ts._instanceTicker.none },
			{ value: 'remote', label: () => i18n.ts._instanceTicker.remote },
			{ value: 'always', label: () => i18n.ts._instanceTicker.always },
		],
	}),
	defineCatalogItem({
		key: 'useGroupedNotifications',
		control: 'switch',
		label: () => i18n.ts.useGroupedNotifications,
	}),
	defineCatalogItem({
		key: 'defaultScheduledNoteDelete',
		control: 'switch',
		label: () => i18n.ts.defaultScheduledNoteDelete,
	}),
	defineCatalogItem({
		key: 'defaultScheduledNoteDeleteTime',
		control: 'number',
		label: () => i18n.ts.defaultScheduledNoteDeleteTime,
		validate: value => typeof value === 'number' && Number.isInteger(value) && value >= 1,
	}),
	defineCatalogItem({
		key: 'disableNoteNyaize',
		control: 'switch',
		label: () => i18n.ts.disableNoteNyaize,
	}),
] as const;

export function getServerRecommendedPreferenceCatalogItem(key: string): ServerRecommendedPreferenceCatalogItem | null {
	return serverRecommendedPreferenceCatalog.find(x => x.key === key) ?? null;
}

function isValidPrimitive(value: unknown): value is ServerRecommendedPreferenceValue {
	return value === null || ['string', 'number', 'boolean'].includes(typeof value);
}

export function validateServerRecommendedPreferences(input: unknown): ValidServerRecommendedPreference[] {
	if (!Array.isArray(input)) return [];

	const result: ValidServerRecommendedPreference[] = [];
	const seen = new Set<string>();
	for (const item of input as RawServerRecommendedPreference[]) {
		if (item == null || typeof item !== 'object') continue;
		if (typeof item.key !== 'string' || !isValidPrimitive(item.value)) continue;
		if (seen.has(item.key)) continue;
		const catalogItem = getServerRecommendedPreferenceCatalogItem(item.key);
		if (catalogItem == null) continue;
		if (catalogItem.control === 'switch' && typeof item.value !== 'boolean') continue;
		if (catalogItem.control === 'number' && typeof item.value !== 'number') continue;
		if ((catalogItem.control === 'text' || catalogItem.control === 'textarea') && item.value !== null && typeof item.value !== 'string') continue;
		if (catalogItem.control === 'select' && catalogItem.options != null && !catalogItem.options.some(x => Object.is(x.value, item.value))) continue;
		if (catalogItem.validate != null && !catalogItem.validate(item.value)) continue;
		seen.add(item.key);
		result.push({
			key: item.key as ServerRecommendedPreferenceKey,
			value: item.value,
		});
	}
	return result;
}

export function getServerRecommendedPreferences(): ValidServerRecommendedPreference[] {
	return validateServerRecommendedPreferences(instance.recommendedClientPreferences)
		.filter(entry => getServerRecommendedPreferenceCatalogItem(entry.key)?.isApplicable?.(entry.value) !== false);
}

export function getDifferingServerRecommendedPreferences(entries = getServerRecommendedPreferences()): ValidServerRecommendedPreference[] {
	return entries.filter(entry => !deepEqual(prefer.s[entry.key], entry.value));
}

export function applyServerRecommendedPreferences(entries: readonly ValidServerRecommendedPreference[]): void {
	for (const entry of entries) {
		if (getServerRecommendedPreferenceCatalogItem(entry.key)?.isApplicable?.(entry.value) === false) continue;
		const wasEnabled = entry.key === 'enableEarthquakeWarning' ? prefer.s.enableEarthquakeWarning : null;
		(prefer.commit as (key: string, value: unknown) => void)(entry.key, deepClone(entry.value));
		if (entry.key === 'enableEarthquakeWarning' && entry.value === true && wasEnabled !== true) {
			void import('@tempura/frontend/utility/tempura-script/earthquake-warning.js')
				.then(({ initEarthquakeWarning }) => initEarthquakeWarning())
				.catch((error: unknown) => {
					console.error('Failed to load the earthquake warning module', error);
				});
		}
	}
}

export function getServerRecommendedPreferencesHash(entries = validateServerRecommendedPreferences(instance.recommendedClientPreferences)): string {
	const canonical = JSON.stringify(entries.map(x => [x.key, x.value]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
	let hash = 2166136261;
	for (let i = 0; i < canonical.length; i++) {
		hash ^= canonical.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}
	return (hash >>> 0).toString(36);
}

export function dismissServerRecommendedPreferences(hash: string): void {
	prefer.commit('serverRecommendedPreferencesDismissedHash', hash);
}

export function formatServerRecommendedPreferenceValue(entry: ValidServerRecommendedPreference, value: ServerRecommendedPreferenceValue = entry.value): string {
	const catalogItem = getServerRecommendedPreferenceCatalogItem(entry.key);
	const option = catalogItem?.options?.find(x => Object.is(x.value, value));
	if (option != null) return option.label();
	if (typeof value === 'boolean') return value ? i18n.ts.enabled : i18n.ts.disabled;
	if (value == null) return i18n.ts.none;
	return String(value);
}
