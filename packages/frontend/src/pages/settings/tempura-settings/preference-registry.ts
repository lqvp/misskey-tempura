/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { i18n } from '@/i18n.js';
import type { PREF_DEF } from '@/preferences/def.js';

// locale-inliner が静的な i18n.ts / i18n.tsx アクセスだけを対象にするため、
// 動的キー解決ではなく翻訳参照を返す関数として保持する。
export type TempuraI18nText = () => string;

export type TempuraPreferenceKey = keyof typeof PREF_DEF;
type DefaultValue<T> = T extends (...args: any[]) => infer R ? R : T;
export type TempuraPreferenceValue<K extends TempuraPreferenceKey> = DefaultValue<(typeof PREF_DEF)[K]['default']>;

type TempuraPreferenceConditionFor<K extends TempuraPreferenceKey> = {
	key: K;
} & ({
	equals: TempuraPreferenceValue<K>;
} | {
	oneOf: readonly TempuraPreferenceValue<K>[];
} | {
	notOneOf: readonly TempuraPreferenceValue<K>[];
});

export type TempuraPreferenceCondition = {
	[K in TempuraPreferenceKey]: TempuraPreferenceConditionFor<K>
}[TempuraPreferenceKey];
export type TempuraPreferenceConditions = TempuraPreferenceCondition | readonly TempuraPreferenceCondition[];

export function matchesTempuraPreferenceConditions(
	conditions: TempuraPreferenceConditions | undefined,
	getValue: <K extends TempuraPreferenceKey>(key: K) => TempuraPreferenceValue<K>,
): boolean {
	if (conditions == null) return true;
	const conditionList = Array.isArray(conditions) ? conditions : [conditions];

	return conditionList.every((condition) => {
		const value: unknown = getValue(condition.key);
		if ('equals' in condition) return Object.is(value, condition.equals);
		if ('oneOf' in condition) return (condition.oneOf as readonly unknown[]).some((expected) => Object.is(value, expected));
		return !(condition.notOneOf as readonly unknown[]).some((expected) => Object.is(value, expected));
	});
}

export type TempuraPreferenceSelectItem<Value> = {
	value: Value;
	label: TempuraI18nText;
};

export type TempuraPreferenceSelectItemsAppender = () => readonly {
	value: string | number | null;
	label: string;
}[];

export type TempuraPreferenceSearch = {
	id?: string;
	parentId: string;
	keywords: readonly string[];
};

type TempuraPreferenceControl<K extends TempuraPreferenceKey> =
	[Extract<TempuraPreferenceValue<K>, boolean>] extends [never]
		? [Extract<TempuraPreferenceValue<K>, number>] extends [never]
			? [Extract<TempuraPreferenceValue<K>, string>] extends [never]
				? never
				: {
					control: 'select';
					items: readonly TempuraPreferenceSelectItem<TempuraPreferenceValue<K>>[];
					appendsSelectItems?: boolean;
				}
			: {
				control: 'number';
				step?: number | string;
				min?: number;
				max?: number;
			}
		: {
			control: 'switch';
		};

export type TempuraPreferenceField<K extends TempuraPreferenceKey> = {
	key: K;
	label: TempuraI18nText;
	caption?: TempuraI18nText;
	search: TempuraPreferenceSearch | false;
	visibleWhen?: TempuraPreferenceConditions;
	disabledWhen?: TempuraPreferenceConditions;
	childrenVisibleWhen?: TempuraPreferenceConditions;
	childrenContainerClass?: string;
	children?: readonly AnyTempuraPreferenceField[];
} & TempuraPreferenceControl<K>;

export type AnyTempuraPreferenceField = {
	[K in TempuraPreferenceKey]: TempuraPreferenceField<K>
}[TempuraPreferenceKey];

export function defineTempuraPreferenceField<K extends TempuraPreferenceKey>(field: TempuraPreferenceField<K>): TempuraPreferenceField<K> {
	return field;
}

export type TempuraPreferenceSearchIndexItem = {
	id: string;
	parentId: string;
	label: TempuraI18nText;
	keywords: string[];
};

export function getTempuraPreferenceSearchMarkerId(field: Pick<AnyTempuraPreferenceField, 'key' | 'search'>): string {
	if (field.search === false) throw new Error(`Preference ${String(field.key)} is not searchable`);
	return field.search.id ?? `tempura-preference-${String(field.key)}`;
}

export function getTempuraPreferenceSearchIndexItems(fields: readonly AnyTempuraPreferenceField[]): TempuraPreferenceSearchIndexItem[] {
	return fields.flatMap((field) => {
		const children = getTempuraPreferenceSearchIndexItems(field.children ?? []);
		if (field.search === false) return children;
		return [{
			id: getTempuraPreferenceSearchMarkerId(field),
			parentId: field.search.parentId,
			label: field.label,
			keywords: [...field.search.keywords],
		}, ...children];
	});
}

const timelineSearchParentId = 'tempura-settings-timeline';

export const tempuraTimelineHidePreferenceFields = [
	defineTempuraPreferenceField({
		key: 'hideLocalTimeLine',
		control: 'switch',
		label: () => i18n.ts.__TL_conf.hideLocalTimeLine,
		caption: () => i18n.ts.__TL_conf.hideLocalTimeLineDescription,
		search: {
			parentId: timelineSearchParentId,
			keywords: ['local', 'timeline', 'hide'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'hideSocialTimeLine',
		control: 'switch',
		label: () => i18n.ts.__TL_conf.hideSocialTimeLine,
		caption: () => i18n.ts.__TL_conf.hideSocialTimeLineDescription,
		search: {
			parentId: timelineSearchParentId,
			keywords: ['social', 'timeline', 'hide'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'hideGlobalTimeLine',
		control: 'switch',
		label: () => i18n.ts.__TL_conf.hideGlobalTimeLine,
		caption: () => i18n.ts.__TL_conf.hideGlobalTimeLineDescription,
		search: {
			parentId: timelineSearchParentId,
			keywords: ['global', 'timeline', 'hide'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'hideLists',
		control: 'switch',
		label: () => i18n.ts.__TL_conf.hideLists,
		caption: () => i18n.ts.__TL_conf.hideListsDescription,
		search: {
			parentId: timelineSearchParentId,
			keywords: ['lists', 'hide'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'hideAntennas',
		control: 'switch',
		label: () => i18n.ts.__TL_conf.hideAntennas,
		caption: () => i18n.ts.__TL_conf.hideAntennasDescription,
		search: {
			parentId: timelineSearchParentId,
			keywords: ['antennas', 'hide'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'hideChannel',
		control: 'switch',
		label: () => i18n.ts.__TL_conf.hideChannel,
		caption: () => i18n.ts.__TL_conf.hideChannelDescription,
		search: {
			parentId: timelineSearchParentId,
			keywords: ['channel', 'hide'],
		},
	}),
] as const;

export const tempuraTimelineRecordPreferenceFields = [
	defineTempuraPreferenceField({
		key: 'enableViewedRenotes',
		control: 'switch',
		label: () => i18n.ts._enableViewedRenotes.title,
		caption: () => i18n.ts._enableViewedRenotes.caption,
		search: {
			parentId: timelineSearchParentId,
			keywords: ['viewed', 'renotes', 'enable'],
		},
	}),
] as const;

export const tempuraTimelinePreferenceFields = [
	...tempuraTimelineHidePreferenceFields,
	...tempuraTimelineRecordPreferenceFields,
] as const;

export const tempuraTimelinePreferenceSearchIndexItems = getTempuraPreferenceSearchIndexItems([...tempuraTimelinePreferenceFields]);

export const tempuraEarthquakeNotificationPreferenceFields = [
	defineTempuraPreferenceField({
		key: 'enableEarthquakeWarning',
		control: 'switch',
		label: () => i18n.ts._earthquakeWarning.enable,
		caption: () => i18n.ts._earthquakeWarning.enableCaption,
		search: {
			parentId: 'tempura-settings-earthquake-notification',
			keywords: ['earthquake', 'warning', 'enable'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'earthquakeWarningIntensity',
		control: 'select',
		label: () => i18n.ts._earthquakeWarning.intensityThreshold,
		caption: () => i18n.ts._earthquakeWarning.intensityDescription,
		items: [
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
		search: {
			parentId: 'tempura-settings-earthquake-notification',
			keywords: ['earthquake', 'intensity', 'threshold'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'earthquakeWarningNotificationStyle',
		control: 'select',
		label: () => i18n.ts._earthquakeWarning.notificationStyle,
		caption: () => i18n.ts._earthquakeWarning.notificationStyleCaption,
		items: [
			{ value: 'simple', label: () => i18n.ts._earthquakeWarning.notificationStyleSimple },
			{ value: 'standard', label: () => i18n.ts._earthquakeWarning.notificationStyleStandard },
			{ value: 'detailed', label: () => i18n.ts._earthquakeWarning.notificationStyleDetailed },
		],
		search: {
			parentId: 'tempura-settings-earthquake-notification',
			keywords: ['earthquake', 'notification', 'display', 'style'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'earthquakeWarningToastDuration',
		control: 'number',
		label: () => i18n.ts._earthquakeWarning.toastDuration,
		caption: () => i18n.ts._earthquakeWarning.toastDurationCaption,
		step: 1000,
		min: 5000,
		search: {
			parentId: 'tempura-settings-earthquake-notification',
			keywords: ['earthquake', 'notification', 'duration', 'time'],
		},
	}),
] as const;

export const tempuraEarthquakeAdditionalFeedPreferenceFields = [
	defineTempuraPreferenceField({
		key: 'enableTsunamiWarning',
		control: 'switch',
		label: () => i18n.ts._earthquakeWarning.tsunamiWarning,
		caption: () => i18n.ts._earthquakeWarning.tsunamiWarningCaption,
		search: {
			parentId: 'tempura-settings-earthquake-additional-feeds',
			keywords: ['tsunami', 'warning', 'advisory'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'enableTsunamiForecastNotification',
		control: 'switch',
		label: () => i18n.ts._earthquakeWarning.tsunamiForecastNotification,
		caption: () => i18n.ts._earthquakeWarning.tsunamiForecastNotificationCaption,
		disabledWhen: {
			key: 'enableTsunamiWarning',
			equals: false,
		},
		search: {
			parentId: 'tempura-settings-earthquake-additional-feeds',
			keywords: ['tsunami', 'forecast', 'wave'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'enableEarthquakeInfoNotification',
		control: 'switch',
		label: () => i18n.ts._earthquakeWarning.earthquakeInfoNotification,
		caption: () => i18n.ts._earthquakeWarning.earthquakeInfoNotificationCaption,
		search: {
			parentId: 'tempura-settings-earthquake-additional-feeds',
			keywords: ['earthquake', 'information', 'confirmed'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'enableSpecialEqNotification',
		control: 'switch',
		label: () => i18n.ts._earthquakeWarning.specialEqNotification,
		caption: () => i18n.ts._earthquakeWarning.specialEqNotificationCaption,
		search: {
			parentId: 'tempura-settings-earthquake-additional-feeds',
			keywords: ['earthquake', 'special', 'nankai', 'hokkaido', 'sanriku'],
		},
	}),
] as const;

export const tempuraEarthquakeSoundPreferenceFields = [
	defineTempuraPreferenceField({
		key: 'enableEarthquakeWarningTts',
		control: 'switch',
		label: () => i18n.ts._earthquakeWarning.enableTts,
		caption: () => i18n.ts._earthquakeWarning.enableTtsCaption,
		search: {
			parentId: 'tempura-settings-earthquake-sound',
			keywords: ['earthquake', 'tts', 'voice', 'speed', 'rate'],
		},
		childrenVisibleWhen: {
			key: 'enableEarthquakeWarningTts',
			equals: true,
		},
		childrenContainerClass: '_gaps_m',
		children: [
			defineTempuraPreferenceField({
				key: 'earthquakeWarningTtsVoice',
				control: 'select',
				label: () => i18n.ts._earthquakeWarning.ttsVoice,
				caption: () => i18n.ts._earthquakeWarning.ttsVoiceCaption,
				items: [
					{ value: null, label: () => i18n.ts._earthquakeWarning.ttsVoiceDefault },
				],
				appendsSelectItems: true,
				search: false,
			}),
			defineTempuraPreferenceField({
				key: 'earthquakeWarningTtsRate',
				control: 'number',
				label: () => i18n.ts._earthquakeWarning.ttsRate,
				caption: () => i18n.ts._earthquakeWarning.ttsRateCaption,
				step: 0.1,
				min: 0.1,
				max: 10,
				search: false,
			}),
		],
	}),
] as const;

export const tempuraEarthquakeRegionPreferenceFields = [
	defineTempuraPreferenceField({
		key: 'enableEarthquakeWarningRegionFilter',
		control: 'switch',
		label: () => i18n.ts._earthquakeWarning.regionFilterEnable,
		caption: () => i18n.ts._earthquakeWarning.regionFilterCaption,
		search: {
			parentId: 'tempura-settings-earthquake-region',
			keywords: ['earthquake', 'region', 'filter', 'enable'],
		},
	}),
] as const;

export const tempuraEarthquakeReportPreferenceFields = [
	defineTempuraPreferenceField({
		key: 'earthquakeWarningThrottleTime',
		control: 'number',
		label: () => i18n.ts._earthquakeWarning.throttleTime,
		caption: () => i18n.ts._earthquakeWarning.throttleTimeCaption,
		step: 10,
		min: 0,
		search: {
			parentId: 'tempura-settings-earthquake-report',
			keywords: ['earthquake', 'notification', 'throttle', 'time'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'earthquakeWarningIgnoreTraining',
		control: 'switch',
		label: () => i18n.ts._earthquakeWarning.ignoreTraining,
		caption: () => i18n.ts._earthquakeWarning.ignoreTrainingCaption,
		search: {
			parentId: 'tempura-settings-earthquake-report',
			keywords: ['earthquake', 'ignore', 'training', 'test'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'earthquakeWarningReportFilterMode',
		control: 'select',
		label: () => i18n.ts._earthquakeWarning.reportFilterMode,
		caption: () => i18n.ts._earthquakeWarning.reportFilterModeCaption,
		items: [
			{ value: 'any', label: () => i18n.ts._earthquakeWarning.reportFilterModeAny },
			{ value: 'nth', label: () => i18n.ts._earthquakeWarning.reportFilterModeNth },
			{ value: 'final', label: () => i18n.ts._earthquakeWarning.reportFilterModeFinal },
			{ value: 'both', label: () => i18n.ts._earthquakeWarning.reportFilterModeBoth },
		],
		search: {
			parentId: 'tempura-settings-earthquake-report',
			keywords: ['earthquake', 'report', 'filter', 'mode'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'earthquakeWarningReportNumber',
		control: 'number',
		label: () => i18n.ts._earthquakeWarning.reportNumber,
		caption: () => i18n.ts._earthquakeWarning.reportNumberCaption,
		min: 1,
		disabledWhen: {
			key: 'earthquakeWarningReportFilterMode',
			notOneOf: ['nth', 'both'],
		},
		search: {
			parentId: 'tempura-settings-earthquake-report',
			keywords: ['earthquake', 'report', 'nth', 'number'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'earthquakeWarningFinalOnly',
		control: 'switch',
		label: () => i18n.ts._earthquakeWarning.finalOnly,
		caption: () => i18n.ts._earthquakeWarning.finalOnlyCaption,
		disabledWhen: {
			key: 'earthquakeWarningReportFilterMode',
			notOneOf: ['final', 'both'],
		},
		search: {
			parentId: 'tempura-settings-earthquake-report',
			keywords: ['earthquake', 'report', 'final', 'only'],
		},
	}),
] as const;

export const tempuraEarthquakeConnectionPreferenceFields = [
	defineTempuraPreferenceField({
		key: 'earthquakeWarningConnectionNotify',
		control: 'switch',
		label: () => i18n.ts._earthquakeWarning.connectionNotify,
		caption: () => i18n.ts._earthquakeWarning.connectionNotifyCaption,
		search: {
			parentId: 'tempura-settings-earthquake-connection',
			keywords: ['earthquake', 'connection', 'notify'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'earthquakeWarningLogLevel',
		control: 'select',
		label: () => i18n.ts._earthquakeWarning.loggingLevel,
		caption: () => i18n.ts._earthquakeWarning.loggingLevelCaption,
		items: [
			{ value: 'none', label: () => i18n.ts._earthquakeWarning.loggingLevelNone },
			{ value: 'basic', label: () => i18n.ts._earthquakeWarning.loggingLevelBasic },
			{ value: 'detailed', label: () => i18n.ts._earthquakeWarning.loggingLevelDetailed },
		],
		search: {
			parentId: 'tempura-settings-earthquake-connection',
			keywords: ['earthquake', 'log', 'level'],
		},
	}),
] as const;

export const tempuraEarthquakePreferenceFields = [
	...tempuraEarthquakeNotificationPreferenceFields,
	...tempuraEarthquakeAdditionalFeedPreferenceFields,
	...tempuraEarthquakeSoundPreferenceFields,
	...tempuraEarthquakeRegionPreferenceFields,
	...tempuraEarthquakeReportPreferenceFields,
	...tempuraEarthquakeConnectionPreferenceFields,
] as const;

export const tempuraEarthquakePreferenceSearchIndexItems = getTempuraPreferenceSearchIndexItems([...tempuraEarthquakePreferenceFields]);
