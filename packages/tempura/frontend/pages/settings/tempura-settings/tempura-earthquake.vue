<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<SearchMarker markerId="tempura-settings-earthquake" :inlining="['tempura-settings-root']" path="/settings/tempura-settings" :keywords="['earthquake', 'alert', 'notification', 'safety']">
	<MkFolder>
		<template #icon><i class="ti ti-alert-triangle"></i></template>
		<template #label><SearchLabel>{{ i18n.ts._earthquakeWarning.settings }}</SearchLabel></template>
		<div class="_gaps_m">
			<MkInfo>
				<div class="license">
					<MkMfm :text="i18n.ts._earthquakeWarning.license"/>
				</div>
			</MkInfo>
			<SearchMarker markerId="tempura-settings-earthquake-notification" :inlining="['tempura-settings-earthquake']" :keywords="['earthquake', 'notification', 'enable', 'intensity', 'style']">
				<FormSection first>
					<template #label><SearchLabel>{{ i18n.ts._tempuraSettings.earthquakeNotification }}</SearchLabel></template>
					<SearchMarker markerId="tempura-preference-enableEarthquakeWarning" data-in-app-search-marker-id="tempura-preference-enableEarthquakeWarning" :label="i18n.ts._earthquakeWarning.enable" :keywords="['earthquake', 'warning', 'enable']">
						<TempuraPreferenceField :field="enableEarthquakeWarningPreferenceField"/>
					</SearchMarker>

					<MkInfo v-if="needsReloadForEarthquakeWarning">
						{{ i18n.ts.reloadRequiredToApplySettings }}
						<div class="_buttons" style="margin-top: 8px;">
							<MkButton inline @click="reload"><i class="ti ti-refresh"></i> {{ i18n.ts.reload }}</MkButton>
						</div>
					</MkInfo>

					<div class="_gaps_s">
						<SearchMarker markerId="tempura-preference-earthquakeWarningIntensity" data-in-app-search-marker-id="tempura-preference-earthquakeWarningIntensity" :label="i18n.ts._earthquakeWarning.intensityThreshold" :keywords="['earthquake', 'intensity', 'threshold']">
							<TempuraPreferenceField :field="earthquakeWarningIntensityPreferenceField"/>
						</SearchMarker>

						<SearchMarker markerId="tempura-preference-earthquakeWarningNotificationStyle" data-in-app-search-marker-id="tempura-preference-earthquakeWarningNotificationStyle" :label="i18n.ts._earthquakeWarning.notificationStyle" :keywords="['earthquake', 'notification', 'display', 'style']">
							<TempuraPreferenceField :field="earthquakeWarningNotificationStylePreferenceField"/>
						</SearchMarker>

						<SearchMarker markerId="tempura-preference-earthquakeWarningToastDuration" data-in-app-search-marker-id="tempura-preference-earthquakeWarningToastDuration" :label="i18n.ts._earthquakeWarning.toastDuration" :keywords="['earthquake', 'notification', 'duration', 'time']">
							<TempuraPreferenceField :field="earthquakeWarningToastDurationPreferenceField"/>
						</SearchMarker>
					</div>
				</FormSection>
			</SearchMarker>

			<SearchMarker markerId="tempura-settings-earthquake-additional-feeds" :inlining="['tempura-settings-earthquake']" :keywords="['earthquake', 'tsunami', 'warning', 'forecast']">
				<FormSection>
					<template #label><SearchLabel>{{ i18n.ts._tempuraSettings.earthquakeAdditionalFeeds }}</SearchLabel></template>
					<div class="_gaps_s">
						<SearchMarker markerId="tempura-preference-enableTsunamiWarning" data-in-app-search-marker-id="tempura-preference-enableTsunamiWarning" :label="i18n.ts._earthquakeWarning.tsunamiWarning" :keywords="['tsunami', 'warning', 'advisory']">
							<TempuraPreferenceField :field="enableTsunamiWarningPreferenceField"/>
						</SearchMarker>

						<SearchMarker markerId="tempura-preference-enableTsunamiForecastNotification" data-in-app-search-marker-id="tempura-preference-enableTsunamiForecastNotification" :label="i18n.ts._earthquakeWarning.tsunamiForecastNotification" :keywords="['tsunami', 'forecast', 'wave']">
							<TempuraPreferenceField :field="enableTsunamiForecastNotificationPreferenceField"/>
						</SearchMarker>

						<SearchMarker markerId="tempura-preference-enableEarthquakeInfoNotification" data-in-app-search-marker-id="tempura-preference-enableEarthquakeInfoNotification" :label="i18n.ts._earthquakeWarning.earthquakeInfoNotification" :keywords="['earthquake', 'information', 'confirmed']">
							<TempuraPreferenceField :field="enableEarthquakeInfoNotificationPreferenceField"/>
						</SearchMarker>

						<SearchMarker markerId="tempura-preference-enableSpecialEqNotification" data-in-app-search-marker-id="tempura-preference-enableSpecialEqNotification" :label="i18n.ts._earthquakeWarning.specialEqNotification" :keywords="['earthquake', 'special', 'nankai', 'hokkaido', 'sanriku']">
							<TempuraPreferenceField :field="enableSpecialEqNotificationPreferenceField"/>
						</SearchMarker>
					</div>
				</FormSection>
			</SearchMarker>

			<SearchMarker markerId="tempura-settings-earthquake-sound" :inlining="['tempura-settings-earthquake']" :keywords="['earthquake', 'sound', 'tts', 'voice']">
				<FormSection>
					<template #label><SearchLabel>{{ i18n.ts._tempuraSettings.earthquakeSound }}</SearchLabel></template>
					<div class="_gaps_s">
						<SearchMarker markerId="tempura-preference-enableEarthquakeWarningTts" data-in-app-search-marker-id="tempura-preference-enableEarthquakeWarningTts" :label="i18n.ts._earthquakeWarning.enableTts" :keywords="['earthquake', 'tts', 'voice', 'speed', 'rate']">
							<TempuraPreferenceField :field="enableEarthquakeWarningTtsPreferenceField" :selectItemsAppenders="selectItemsAppenders"/>
						</SearchMarker>
					</div>
				</FormSection>
			</SearchMarker>

			<!-- 地域フィルタリング設定 -->
			<SearchMarker markerId="tempura-settings-earthquake-region" :inlining="['tempura-settings-earthquake']" :keywords="['earthquake', 'region', 'filter']">
				<FormSection>
					<template #label><SearchLabel>{{ i18n.ts._tempuraSettings.earthquakeRegion }}</SearchLabel></template>
					<div class="_gaps_s">
						<SearchMarker markerId="tempura-preference-enableEarthquakeWarningRegionFilter" data-in-app-search-marker-id="tempura-preference-enableEarthquakeWarningRegionFilter" :label="i18n.ts._earthquakeWarning.regionFilterEnable" :keywords="['earthquake', 'region', 'filter', 'enable']">
							<TempuraPreferenceField :field="enableEarthquakeWarningRegionFilterPreferenceField"/>
						</SearchMarker>
						<div v-if="enableEarthquakeWarningRegionFilter">
							<!-- TODO: Consider extracting the following region filter switches into a separate, reusable component -->
							<MkFolder :defaultOpen="false">
								<template #label><span :id="regionSwitchesLabelId"><SearchLabel>{{ i18n.ts._earthquakeWarning.regionFilterAreaLabel }}</SearchLabel></span></template>
								<div class="_gaps_s region-switches" role="group" :aria-labelledby="regionSwitchesLabelId">
									<MkSwitch v-model="regionFilters.hokkaido" :aria-label="i18n.ts._earthquakeWarning.regionFilterAreas.hokkaido">
										{{ i18n.ts._earthquakeWarning.regionFilterAreas.hokkaido }}
									</MkSwitch>

									<MkSwitch v-model="regionFilters.tohoku" :aria-label="i18n.ts._earthquakeWarning.regionFilterAreas.tohoku">
										{{ i18n.ts._earthquakeWarning.regionFilterAreas.tohoku }}
									</MkSwitch>

									<MkSwitch v-model="regionFilters.kanto" :aria-label="i18n.ts._earthquakeWarning.regionFilterAreas.kanto">
										{{ i18n.ts._earthquakeWarning.regionFilterAreas.kanto }}
									</MkSwitch>

									<MkSwitch v-model="regionFilters.chubu" :aria-label="i18n.ts._earthquakeWarning.regionFilterAreas.chubu">
										{{ i18n.ts._earthquakeWarning.regionFilterAreas.chubu }}
									</MkSwitch>

									<MkSwitch v-model="regionFilters.kinki" :aria-label="i18n.ts._earthquakeWarning.regionFilterAreas.kinki">
										{{ i18n.ts._earthquakeWarning.regionFilterAreas.kinki }}
									</MkSwitch>

									<MkSwitch v-model="regionFilters.chugoku" :aria-label="i18n.ts._earthquakeWarning.regionFilterAreas.chugoku">
										{{ i18n.ts._earthquakeWarning.regionFilterAreas.chugoku }}
									</MkSwitch>

									<MkSwitch v-model="regionFilters.shikoku" :aria-label="i18n.ts._earthquakeWarning.regionFilterAreas.shikoku">
										{{ i18n.ts._earthquakeWarning.regionFilterAreas.shikoku }}
									</MkSwitch>

									<MkSwitch v-model="regionFilters.kyushu" :aria-label="i18n.ts._earthquakeWarning.regionFilterAreas.kyushu">
										{{ i18n.ts._earthquakeWarning.regionFilterAreas.kyushu }}
									</MkSwitch>
								</div>
								<p class="_caption">{{ i18n.ts._earthquakeWarning.regionFilterAreaCaption }}</p>
							</MkFolder>
						</div>
					</div>
				</FormSection>
			</SearchMarker>

			<!-- 通知抑制設定 -->
			<SearchMarker markerId="tempura-settings-earthquake-report" :inlining="['tempura-settings-earthquake']" :keywords="['earthquake', 'report', 'throttle', 'training']">
				<FormSection>
					<template #label><SearchLabel>{{ i18n.ts._tempuraSettings.earthquakeReport }}</SearchLabel></template>
					<div class="_gaps_s">
						<SearchMarker markerId="tempura-preference-earthquakeWarningThrottleTime" data-in-app-search-marker-id="tempura-preference-earthquakeWarningThrottleTime" :label="i18n.ts._earthquakeWarning.throttleTime" :keywords="['earthquake', 'notification', 'throttle', 'time']">
							<TempuraPreferenceField :field="earthquakeWarningThrottleTimePreferenceField"/>
						</SearchMarker>

						<SearchMarker markerId="tempura-preference-earthquakeWarningIgnoreTraining" data-in-app-search-marker-id="tempura-preference-earthquakeWarningIgnoreTraining" :label="i18n.ts._earthquakeWarning.ignoreTraining" :keywords="['earthquake', 'ignore', 'training', 'test']">
							<TempuraPreferenceField :field="earthquakeWarningIgnoreTrainingPreferenceField"/>
						</SearchMarker>

						<SearchMarker markerId="tempura-preference-earthquakeWarningReportFilterMode" data-in-app-search-marker-id="tempura-preference-earthquakeWarningReportFilterMode" :label="i18n.ts._earthquakeWarning.reportFilterMode" :keywords="['earthquake', 'report', 'filter', 'mode']">
							<TempuraPreferenceField :field="earthquakeWarningReportFilterModePreferenceField"/>
						</SearchMarker>

						<SearchMarker markerId="tempura-preference-earthquakeWarningReportNumber" data-in-app-search-marker-id="tempura-preference-earthquakeWarningReportNumber" :label="i18n.ts._earthquakeWarning.reportNumber" :keywords="['earthquake', 'report', 'nth', 'number']">
							<TempuraPreferenceField :field="earthquakeWarningReportNumberPreferenceField"/>
						</SearchMarker>

						<SearchMarker markerId="tempura-preference-earthquakeWarningFinalOnly" data-in-app-search-marker-id="tempura-preference-earthquakeWarningFinalOnly" :label="i18n.ts._earthquakeWarning.finalOnly" :keywords="['earthquake', 'report', 'final', 'only']">
							<TempuraPreferenceField :field="earthquakeWarningFinalOnlyPreferenceField"/>
						</SearchMarker>

						<MkButton primary @click="testEarthquakeAlert"><i class="ti ti-bell-ringing"></i> {{ i18n.ts._earthquakeWarning.testNotification }}</MkButton>
						<div class="test-caption">{{ i18n.ts._earthquakeWarning.testNotificationCaption }}</div>
					</div>
				</FormSection>
			</SearchMarker>

			<!-- Connection & Logging Settings -->
			<SearchMarker markerId="tempura-settings-earthquake-connection" :inlining="['tempura-settings-earthquake']" :keywords="['earthquake', 'connection', 'log']">
				<FormSection>
					<template #label><SearchLabel>{{ i18n.ts._tempuraSettings.earthquakeConnection }}</SearchLabel></template>

					<div class="_gaps_s">
						<SearchMarker markerId="tempura-preference-earthquakeWarningConnectionNotify" data-in-app-search-marker-id="tempura-preference-earthquakeWarningConnectionNotify" :label="i18n.ts._earthquakeWarning.connectionNotify" :keywords="['earthquake', 'connection', 'notify']">
							<TempuraPreferenceField :field="earthquakeWarningConnectionNotifyPreferenceField"/>
						</SearchMarker>

						<SearchMarker markerId="tempura-preference-earthquakeWarningLogLevel" data-in-app-search-marker-id="tempura-preference-earthquakeWarningLogLevel" :label="i18n.ts._earthquakeWarning.loggingLevel" :keywords="['earthquake', 'log', 'level']">
							<TempuraPreferenceField :field="earthquakeWarningLogLevelPreferenceField"/>
						</SearchMarker>

						<div v-if="earthquakeWarningLogLevel !== 'none'" class="log-actions">
							<MkButton class="log-button" @click="viewLogs('connection')"><i class="ti ti-history"></i> {{ i18n.ts._earthquakeWarning.connectionLogs }}</MkButton>

							<MkButton v-if="earthquakeWarningLogLevel === 'detailed'" class="log-button" @click="viewLogs('data')"><i class="ti ti-database"></i> {{ i18n.ts._earthquakeWarning.dataLogs }}</MkButton>

							<MkButton class="log-button" danger @click="clearLogs"><i class="ti ti-eraser"></i> {{ i18n.ts._earthquakeWarning.clearLogs }}</MkButton>
						</div>
					</div>
				</FormSection>
			</SearchMarker>
		</div>
	</MkFolder>
</SearchMarker>
</template>

<script lang="ts" setup>
import { computed, reactive, watch, onMounted, ref, onBeforeUnmount, useId } from 'vue';
import MkSwitch from '@/components/MkSwitch.vue';
import MkButton from '@/components/MkButton.vue';
import MkFolder from '@/components/MkFolder.vue';
import FormSection from '@/components/form/section.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkMfm from '@/components/global/MkMfm.js';
import { suggestReload } from '@/utility/reload-suggest.js';
import { unisonReload } from '@/utility/unison-reload.js';
import { testEarthquakeAlert, getConnectionLogs, getDataLogs, clearAllLogs } from '@tempura/frontend/utility/tempura-script/earthquake-warning.js';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';
import TempuraPreferenceField from '@tempura/frontend/pages/settings/tempura-settings/components/TempuraPreferenceField.vue';
import {
	tempuraEarthquakeAdditionalFeedPreferenceFields,
	tempuraEarthquakeConnectionPreferenceFields,
	tempuraEarthquakeNotificationPreferenceFields,
	tempuraEarthquakeRegionPreferenceFields,
	tempuraEarthquakeReportPreferenceFields,
	tempuraEarthquakeSoundPreferenceFields,
} from '@tempura/frontend/pages/settings/tempura-settings/preference-registry.js';
import type {
	TempuraPreferenceKey,
	TempuraPreferenceSelectItemsAppender,
} from '@tempura/frontend/pages/settings/tempura-settings/preference-registry.js';

const [
	enableEarthquakeWarningPreferenceField,
	earthquakeWarningIntensityPreferenceField,
	earthquakeWarningNotificationStylePreferenceField,
	earthquakeWarningToastDurationPreferenceField,
] = tempuraEarthquakeNotificationPreferenceFields;
const [
	enableTsunamiWarningPreferenceField,
	enableTsunamiForecastNotificationPreferenceField,
	enableEarthquakeInfoNotificationPreferenceField,
	enableSpecialEqNotificationPreferenceField,
] = tempuraEarthquakeAdditionalFeedPreferenceFields;
const [enableEarthquakeWarningTtsPreferenceField] = tempuraEarthquakeSoundPreferenceFields;
const [enableEarthquakeWarningRegionFilterPreferenceField] = tempuraEarthquakeRegionPreferenceFields;
const [
	earthquakeWarningThrottleTimePreferenceField,
	earthquakeWarningIgnoreTrainingPreferenceField,
	earthquakeWarningReportFilterModePreferenceField,
	earthquakeWarningReportNumberPreferenceField,
	earthquakeWarningFinalOnlyPreferenceField,
] = tempuraEarthquakeReportPreferenceFields;
const [
	earthquakeWarningConnectionNotifyPreferenceField,
	earthquakeWarningLogLevelPreferenceField,
] = tempuraEarthquakeConnectionPreferenceFields;

// State
const regionSwitchesLabelId = useId();

const availableVoices = ref<SpeechSynthesisVoice[]>([]);

const populateVoices = () => {
	const voices = window.speechSynthesis.getVoices();
	availableVoices.value = voices.filter(v => v.lang.startsWith('ja'));
	if (availableVoices.value.length === 0) {
		availableVoices.value = voices;
	}
};

const earthquakeWarningTtsVoiceItems = computed(() => availableVoices.value.map((voice) => {
	const displayName = voice.name ?? voice.voiceURI ?? voice.lang;
	return {
		value: voice.voiceURI,
		label: `${displayName} (${voice.lang})`,
	};
}));

const selectItemsAppenders: Partial<Record<TempuraPreferenceKey, TempuraPreferenceSelectItemsAppender>> = {
	earthquakeWarningTtsVoice: () => earthquakeWarningTtsVoiceItems.value,
};

// 選択された地域をリアクティブに管理するためのオブジェクト
const regionFilters = reactive({
	hokkaido: false,
	tohoku: false,
	kanto: false,
	chubu: false,
	kinki: false,
	chugoku: false,
	shikoku: false,
	kyushu: false,
});
type RegionKey = keyof typeof regionFilters;

// 地域フィルタの取得・設定
watch(regionFilters, () => {
	const regions: string[] = [];
	for (const [region, selected] of Object.entries(regionFilters) as Array<[RegionKey, boolean]>) {
		if (selected) regions.push(region);
	}
	prefer.commit('earthquakeWarningRegionFilter', regions);
}, { deep: true });

// 初期値の設定
onMounted(() => {
	const savedRegions = prefer.r.earthquakeWarningRegionFilter.value;
	if (Array.isArray(savedRegions)) {
		for (const region of savedRegions) {
			if (region in regionFilters) {
				regionFilters[region as RegionKey] = true;
			}
		}
	}

	populateVoices();
	if (window.speechSynthesis.onvoiceschanged !== undefined) {
		window.speechSynthesis.onvoiceschanged = populateVoices;
	}
});

onBeforeUnmount(() => {
	if (window.speechSynthesis.onvoiceschanged !== undefined) {
		window.speechSynthesis.onvoiceschanged = null;
	}
});

const enableEarthquakeWarningRegionFilter = computed(() => prefer.r.enableEarthquakeWarningRegionFilter.value);
const earthquakeWarningLogLevel = computed(() => prefer.r.earthquakeWarningLogLevel.value);

/**
 * ログを表示する
 */
function viewLogs(type: 'connection' | 'data') {
	const logs = type === 'connection' ? getConnectionLogs() : getDataLogs();
	const title = type === 'connection'
		? i18n.ts._earthquakeWarning.connectionLogs
		: i18n.ts._earthquakeWarning.dataLogs;

	os.alert({
		title: title,
		text: formatLogs(logs),
		type: 'info',
	});
}

/**
 * ログをフォーマットする
 */
function formatLogs(logs: any[]) {
	if (!logs || logs.length === 0) {
		return i18n.ts.nothing;
	}

	return logs.map(log => {
		const time = log.timestamp.toLocaleTimeString();
		let content = `[${time}] [${log.type}] ${log.message || JSON.stringify(log.data)}`;
		return content;
	}).join('\n');
}

/**
 * すべてのログをクリアする
 */
function clearLogs() {
	os.confirm({
		type: 'warning',
		text: i18n.ts.areYouSure,
	}).then(({ canceled }) => {
		if (canceled) return;
		clearAllLogs();
		os.success();
	});
}

// 地震速報の有効化は起動時にしか評価されない（main-boot がモジュールを遅延ロードするかどうかの判定と、
// WebSocket 接続の確立に使われる）。そのため起動時の値と現在値が食い違っている間だけ再読み込みを案内する。
// それ以外の設定は通知処理のたびに prefer から読み直されるので即時反映され、リロードは不要。
const startupEnableEarthquakeWarning = prefer.s.enableEarthquakeWarning;
const needsReloadForEarthquakeWarning = computed(() => prefer.r.enableEarthquakeWarning.value !== startupEnableEarthquakeWarning);

function reload() {
	unisonReload();
}

watch(needsReloadForEarthquakeWarning, (needsReload) => {
	// 「スキップ」で案内を閉じたあとでも、設定値を切り替え直さずに案内を戻せるよう自前のボタンを出す。
	// 共有フラグ (shouldSuggestReload) は他機能と共用なので、起動時の値に戻ったときは触らない。
	if (needsReload) suggestReload();
});
</script>

<style lang="scss" scoped>
.test-caption {
	color: var(--fgTransparentWeak);
	font-size: 0.85em;
	padding: 8px 0;
}

.license {
	font-size: 0.9em;
	line-height: 1.5;
}

.log-actions {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
	margin-top: 8px;
}

.log-button {
	flex: 1;
	min-width: 150px;
}

.region-switches {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
	gap: 12px;
}
</style>
