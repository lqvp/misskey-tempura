/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { ILocale, Locale, ParameterizedString } from 'i18n';
import type { PREF_DEF } from '@/preferences/def.js';

type FlattenKeys<T extends ILocale, TPrediction> = keyof {
	[K in keyof T as T[K] extends ILocale
		? FlattenKeys<T[K], TPrediction> extends infer C extends string
			? `${K & string}.${C}`
			: never
		: T[K] extends TPrediction
			? K
			: never]: T[K];
};

type ParametersOf<T extends ILocale, TKey extends FlattenKeys<T, ParameterizedString>> = TKey extends `${infer K}.${infer C}`
	// @ts-expect-error -- C は明らかに FlattenKeys<T[K], ParameterizedString> になるが、型システムはここでは TKey がドット区切りであることのコンテキストを持たないので、型システムに合法にて示すことはできない。
	? ParametersOf<T[K], C>
	: TKey extends keyof T
		? T[TKey] extends ParameterizedString<infer P>
			? P
			: never
		: never;

export type TempuraPlainI18nKey = Exclude<FlattenKeys<Locale, string>, FlattenKeys<Locale, ParameterizedString>>;
export type TempuraParameterizedI18nKey = FlattenKeys<Locale, ParameterizedString>;
export type TempuraI18nText = TempuraPlainI18nKey | {
	[K in TempuraParameterizedI18nKey]: {
		key: K;
		params: { readonly [_ in ParametersOf<Locale, K>]: string | number };
	}
}[TempuraParameterizedI18nKey];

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
	label: TempuraPlainI18nKey;
	caption?: TempuraPlainI18nKey;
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
	labelKey: TempuraPlainI18nKey;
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
			labelKey: field.label,
			keywords: [...field.search.keywords],
		}, ...children];
	});
}

function flattenTempuraPreferenceFields(fields: readonly AnyTempuraPreferenceField[]): AnyTempuraPreferenceField[] {
	return fields.flatMap((field) => [field, ...flattenTempuraPreferenceFields(field.children ?? [])]);
}

export function getTempuraPreferenceChildMarkerIds(parentId: string, fields: readonly AnyTempuraPreferenceField[]): string[] {
	return flattenTempuraPreferenceFields(fields)
		.filter((field) => field.search !== false && field.search.parentId === parentId)
		.map((field) => getTempuraPreferenceSearchMarkerId(field));
}

const timelineSearchParentId = 'tempura-settings-timeline';

export const tempuraTimelineHidePreferenceFields = [
	defineTempuraPreferenceField({
		key: 'hideLocalTimeLine',
		control: 'switch',
		label: '__TL_conf.hideLocalTimeLine',
		caption: '__TL_conf.hideLocalTimeLineDescription',
		search: {
			parentId: timelineSearchParentId,
			keywords: ['local', 'timeline', 'hide'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'hideSocialTimeLine',
		control: 'switch',
		label: '__TL_conf.hideSocialTimeLine',
		caption: '__TL_conf.hideSocialTimeLineDescription',
		search: {
			parentId: timelineSearchParentId,
			keywords: ['social', 'timeline', 'hide'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'hideGlobalTimeLine',
		control: 'switch',
		label: '__TL_conf.hideGlobalTimeLine',
		caption: '__TL_conf.hideGlobalTimeLineDescription',
		search: {
			parentId: timelineSearchParentId,
			keywords: ['global', 'timeline', 'hide'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'hideLists',
		control: 'switch',
		label: '__TL_conf.hideLists',
		caption: '__TL_conf.hideListsDescription',
		search: {
			parentId: timelineSearchParentId,
			keywords: ['lists', 'hide'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'hideAntennas',
		control: 'switch',
		label: '__TL_conf.hideAntennas',
		caption: '__TL_conf.hideAntennasDescription',
		search: {
			parentId: timelineSearchParentId,
			keywords: ['antennas', 'hide'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'hideChannel',
		control: 'switch',
		label: '__TL_conf.hideChannel',
		caption: '__TL_conf.hideChannelDescription',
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
		label: '_enableViewedRenotes.title',
		caption: '_enableViewedRenotes.caption',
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
		label: '_earthquakeWarning.enable',
		caption: '_earthquakeWarning.enableCaption',
		search: {
			parentId: 'tempura-settings-earthquake-notification',
			keywords: ['earthquake', 'warning', 'enable'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'earthquakeWarningIntensity',
		control: 'select',
		label: '_earthquakeWarning.intensityThreshold',
		caption: '_earthquakeWarning.intensityDescription',
		items: [
			{ value: '1', label: { key: '_earthquakeWarning.shindo', params: { shindo: 1 } } },
			{ value: '2', label: { key: '_earthquakeWarning.shindo', params: { shindo: 2 } } },
			{ value: '3', label: { key: '_earthquakeWarning.shindo', params: { shindo: 3 } } },
			{ value: '4', label: { key: '_earthquakeWarning.shindo', params: { shindo: 4 } } },
			{ value: '5-', label: { key: '_earthquakeWarning.shindo', params: { shindo: '5-' } } },
			{ value: '5+', label: { key: '_earthquakeWarning.shindo', params: { shindo: '5+' } } },
			{ value: '6-', label: { key: '_earthquakeWarning.shindo', params: { shindo: '6-' } } },
			{ value: '6+', label: { key: '_earthquakeWarning.shindo', params: { shindo: '6+' } } },
			{ value: '7', label: { key: '_earthquakeWarning.shindo', params: { shindo: 7 } } },
		],
		search: {
			parentId: 'tempura-settings-earthquake-notification',
			keywords: ['earthquake', 'intensity', 'threshold'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'earthquakeWarningNotificationStyle',
		control: 'select',
		label: '_earthquakeWarning.notificationStyle',
		caption: '_earthquakeWarning.notificationStyleCaption',
		items: [
			{ value: 'simple', label: '_earthquakeWarning.notificationStyleSimple' },
			{ value: 'standard', label: '_earthquakeWarning.notificationStyleStandard' },
			{ value: 'detailed', label: '_earthquakeWarning.notificationStyleDetailed' },
		],
		search: {
			parentId: 'tempura-settings-earthquake-notification',
			keywords: ['earthquake', 'notification', 'display', 'style'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'earthquakeWarningToastDuration',
		control: 'number',
		label: '_earthquakeWarning.toastDuration',
		caption: '_earthquakeWarning.toastDurationCaption',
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
		label: '_earthquakeWarning.tsunamiWarning',
		caption: '_earthquakeWarning.tsunamiWarningCaption',
		search: {
			parentId: 'tempura-settings-earthquake-additional-feeds',
			keywords: ['tsunami', 'warning', 'advisory'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'enableTsunamiForecastNotification',
		control: 'switch',
		label: '_earthquakeWarning.tsunamiForecastNotification',
		caption: '_earthquakeWarning.tsunamiForecastNotificationCaption',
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
		label: '_earthquakeWarning.earthquakeInfoNotification',
		caption: '_earthquakeWarning.earthquakeInfoNotificationCaption',
		search: {
			parentId: 'tempura-settings-earthquake-additional-feeds',
			keywords: ['earthquake', 'information', 'confirmed'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'enableSpecialEqNotification',
		control: 'switch',
		label: '_earthquakeWarning.specialEqNotification',
		caption: '_earthquakeWarning.specialEqNotificationCaption',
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
		label: '_earthquakeWarning.enableTts',
		caption: '_earthquakeWarning.enableTtsCaption',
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
				label: '_earthquakeWarning.ttsVoice',
				caption: '_earthquakeWarning.ttsVoiceCaption',
				items: [
					{ value: null, label: '_earthquakeWarning.ttsVoiceDefault' },
				],
				appendsSelectItems: true,
				search: false,
			}),
			defineTempuraPreferenceField({
				key: 'earthquakeWarningTtsRate',
				control: 'number',
				label: '_earthquakeWarning.ttsRate',
				caption: '_earthquakeWarning.ttsRateCaption',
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
		label: '_earthquakeWarning.regionFilterEnable',
		caption: '_earthquakeWarning.regionFilterCaption',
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
		label: '_earthquakeWarning.throttleTime',
		caption: '_earthquakeWarning.throttleTimeCaption',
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
		label: '_earthquakeWarning.ignoreTraining',
		caption: '_earthquakeWarning.ignoreTrainingCaption',
		search: {
			parentId: 'tempura-settings-earthquake-report',
			keywords: ['earthquake', 'ignore', 'training', 'test'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'earthquakeWarningReportFilterMode',
		control: 'select',
		label: '_earthquakeWarning.reportFilterMode',
		caption: '_earthquakeWarning.reportFilterModeCaption',
		items: [
			{ value: 'any', label: '_earthquakeWarning.reportFilterModeAny' },
			{ value: 'nth', label: '_earthquakeWarning.reportFilterModeNth' },
			{ value: 'final', label: '_earthquakeWarning.reportFilterModeFinal' },
			{ value: 'both', label: '_earthquakeWarning.reportFilterModeBoth' },
		],
		search: {
			parentId: 'tempura-settings-earthquake-report',
			keywords: ['earthquake', 'report', 'filter', 'mode'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'earthquakeWarningReportNumber',
		control: 'number',
		label: '_earthquakeWarning.reportNumber',
		caption: '_earthquakeWarning.reportNumberCaption',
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
		label: '_earthquakeWarning.finalOnly',
		caption: '_earthquakeWarning.finalOnlyCaption',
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
		label: '_earthquakeWarning.connectionNotify',
		caption: '_earthquakeWarning.connectionNotifyCaption',
		search: {
			parentId: 'tempura-settings-earthquake-connection',
			keywords: ['earthquake', 'connection', 'notify'],
		},
	}),
	defineTempuraPreferenceField({
		key: 'earthquakeWarningLogLevel',
		control: 'select',
		label: '_earthquakeWarning.loggingLevel',
		caption: '_earthquakeWarning.loggingLevelCaption',
		items: [
			{ value: 'none', label: '_earthquakeWarning.loggingLevelNone' },
			{ value: 'basic', label: '_earthquakeWarning.loggingLevelBasic' },
			{ value: 'detailed', label: '_earthquakeWarning.loggingLevelDetailed' },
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
