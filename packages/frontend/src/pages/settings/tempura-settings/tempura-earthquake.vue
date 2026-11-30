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
					<SearchMarker :keywords="['earthquake', 'warning', 'enable']">
						<MkPreferenceContainer k="enableEarthquakeWarning">
							<MkSwitch v-model="enableEarthquakeWarning">
								<SearchLabel>{{ i18n.ts._earthquakeWarning.enable }}</SearchLabel>
								<template #caption>{{ i18n.ts._earthquakeWarning.enableCaption }}</template>
							</MkSwitch>
						</MkPreferenceContainer>
					</SearchMarker>

					<MkInfo v-if="needsReloadForEarthquakeWarning">
						{{ i18n.ts.reloadRequiredToApplySettings }}
						<div class="_buttons" style="margin-top: 8px;">
							<MkButton inline @click="reload"><i class="ti ti-refresh"></i> {{ i18n.ts.reload }}</MkButton>
						</div>
					</MkInfo>

					<div class="_gaps_s">
						<SearchMarker :keywords="['earthquake', 'intensity', 'threshold']">
							<MkPreferenceContainer k="earthquakeWarningIntensity">
								<MkSelect v-model="earthquakeWarningIntensity" :items="earthquakeWarningIntensityItems">
									<template #label><SearchLabel>{{ i18n.ts._earthquakeWarning.intensityThreshold }}</SearchLabel></template>
									<template #caption>{{ i18n.ts._earthquakeWarning.intensityDescription }}</template>
								</MkSelect>
							</MkPreferenceContainer>
						</SearchMarker>

						<SearchMarker :keywords="['earthquake', 'notification', 'display', 'style']">
							<MkPreferenceContainer k="earthquakeWarningNotificationStyle">
								<MkSelect v-model="earthquakeWarningNotificationStyle" :items="earthquakeWarningNotificationStyleItems">
									<template #label><SearchLabel>{{ i18n.ts._earthquakeWarning.notificationStyle }}</SearchLabel></template>
									<template #caption>{{ i18n.ts._earthquakeWarning.notificationStyleCaption }}</template>
								</MkSelect>
							</MkPreferenceContainer>
						</SearchMarker>

						<SearchMarker :keywords="['earthquake', 'notification', 'duration', 'time']">
							<MkPreferenceContainer k="earthquakeWarningToastDuration">
								<MkInput v-model="earthquakeWarningToastDuration" type="number" step="1000" :min="5000">
									<template #label><SearchLabel>{{ i18n.ts._earthquakeWarning.toastDuration }}</SearchLabel></template>
									<template #caption>{{ i18n.ts._earthquakeWarning.toastDurationCaption }}</template>
								</MkInput>
							</MkPreferenceContainer>
						</SearchMarker>
					</div>
				</FormSection>
			</SearchMarker>

			<SearchMarker markerId="tempura-settings-earthquake-additional-feeds" :inlining="['tempura-settings-earthquake']" :keywords="['earthquake', 'tsunami', 'warning', 'forecast']">
				<FormSection>
					<template #label><SearchLabel>{{ i18n.ts._tempuraSettings.earthquakeAdditionalFeeds }}</SearchLabel></template>
					<div class="_gaps_s">
						<SearchMarker :keywords="['tsunami', 'warning', 'advisory']">
							<MkPreferenceContainer k="enableTsunamiWarning">
								<MkSwitch v-model="enableTsunamiWarning">
									<template #label><SearchLabel>{{ i18n.ts._earthquakeWarning.tsunamiWarning }}</SearchLabel></template>
									<template #caption>{{ i18n.ts._earthquakeWarning.tsunamiWarningCaption }}</template>
								</MkSwitch>
							</MkPreferenceContainer>
						</SearchMarker>

						<SearchMarker :keywords="['tsunami', 'forecast', 'wave']">
							<MkPreferenceContainer k="enableTsunamiForecastNotification">
								<MkSwitch v-model="enableTsunamiForecastNotification" :disabled="!enableTsunamiWarning">
									<template #label><SearchLabel>{{ i18n.ts._earthquakeWarning.tsunamiForecastNotification }}</SearchLabel></template>
									<template #caption>{{ i18n.ts._earthquakeWarning.tsunamiForecastNotificationCaption }}</template>
								</MkSwitch>
							</MkPreferenceContainer>
						</SearchMarker>

						<SearchMarker :keywords="['earthquake', 'information', 'confirmed']">
							<MkPreferenceContainer k="enableEarthquakeInfoNotification">
								<MkSwitch v-model="enableEarthquakeInfoNotification">
									<template #label><SearchLabel>{{ i18n.ts._earthquakeWarning.earthquakeInfoNotification }}</SearchLabel></template>
									<template #caption>{{ i18n.ts._earthquakeWarning.earthquakeInfoNotificationCaption }}</template>
								</MkSwitch>
							</MkPreferenceContainer>
						</SearchMarker>

						<SearchMarker :keywords="['earthquake', 'special', 'nankai', 'hokkaido', 'sanriku']">
							<MkPreferenceContainer k="enableSpecialEqNotification">
								<MkSwitch v-model="enableSpecialEqNotification">
									<template #label><SearchLabel>{{ i18n.ts._earthquakeWarning.specialEqNotification }}</SearchLabel></template>
									<template #caption>{{ i18n.ts._earthquakeWarning.specialEqNotificationCaption }}</template>
								</MkSwitch>
							</MkPreferenceContainer>
						</SearchMarker>
					</div>
				</FormSection>
			</SearchMarker>

			<SearchMarker markerId="tempura-settings-earthquake-sound" :inlining="['tempura-settings-earthquake']" :keywords="['earthquake', 'sound', 'tts', 'voice']">
				<FormSection>
					<template #label><SearchLabel>{{ i18n.ts._tempuraSettings.earthquakeSound }}</SearchLabel></template>
					<div class="_gaps_s">
						<SearchMarker :keywords="['earthquake', 'sound', 'enable']">
							<MkPreferenceContainer k="earthquakeWarningSound">
								<MkSwitch v-model="earthquakeWarningSound">
									<template #label><SearchLabel>{{ i18n.ts._earthquakeWarning.soundEnable }}</SearchLabel></template>
									<template #caption>{{ i18n.ts._earthquakeWarning.soundEnableCaption }}</template>
								</MkSwitch>
							</MkPreferenceContainer>
						</SearchMarker>

						<SearchMarker :keywords="['earthquake', 'sound', 'type']">
							<MkPreferenceContainer k="earthquakeWarningSoundType">
								<MkSelect v-if="earthquakeWarningSound" v-model="earthquakeWarningSoundType" :items="earthquakeWarningSoundTypeItems">
									<template #label><SearchLabel>{{ i18n.ts._earthquakeWarning.soundType }}</SearchLabel></template>
									<template #caption>{{ i18n.ts._earthquakeWarning.soundTypeCaption }}</template>
								</MkSelect>
							</MkPreferenceContainer>
						</SearchMarker>

						<SearchMarker :keywords="['earthquake', 'tts', 'voice', 'speed', 'rate']">
							<MkPreferenceContainer k="enableEarthquakeWarningTts">
								<MkSwitch v-model="enableEarthquakeWarningTts">
									<template #label><SearchLabel>{{ i18n.ts._earthquakeWarning.enableTts }}</SearchLabel></template>
									<template #caption>{{ i18n.ts._earthquakeWarning.enableTtsCaption }}</template>
								</MkSwitch>
							</MkPreferenceContainer>

							<div v-if="enableEarthquakeWarningTts" class="_gaps_m">
								<MkPreferenceContainer k="earthquakeWarningTtsVoice">
									<MkSelect v-model="earthquakeWarningTtsVoice" :items="earthquakeWarningTtsVoiceItems">
										<template #label><SearchLabel>{{ i18n.ts._earthquakeWarning.ttsVoice }}</SearchLabel></template>
										<template #caption>{{ i18n.ts._earthquakeWarning.ttsVoiceCaption }}</template>
									</MkSelect>
								</MkPreferenceContainer>

								<MkPreferenceContainer k="earthquakeWarningTtsRate">
									<MkInput v-model="earthquakeWarningTtsRate" type="number" step="0.1" :min="0.1" :max="10">
										<template #label><SearchLabel>{{ i18n.ts._earthquakeWarning.ttsRate }}</SearchLabel></template>
										<template #caption>{{ i18n.ts._earthquakeWarning.ttsRateCaption }}</template>
									</MkInput>
								</MkPreferenceContainer>
							</div>
						</SearchMarker>
					</div>
				</FormSection>
			</SearchMarker>

			<!-- 地域フィルタリング設定 -->
			<SearchMarker markerId="tempura-settings-earthquake-region" :inlining="['tempura-settings-earthquake']" :keywords="['earthquake', 'region', 'filter']">
				<FormSection>
					<template #label><SearchLabel>{{ i18n.ts._tempuraSettings.earthquakeRegion }}</SearchLabel></template>
					<div class="_gaps_s">
						<SearchMarker :keywords="['earthquake', 'region', 'filter', 'enable']">
							<MkPreferenceContainer k="enableEarthquakeWarningRegionFilter">
								<MkSwitch v-model="enableEarthquakeWarningRegionFilter">
									<template #label><SearchLabel>{{ i18n.ts._earthquakeWarning.regionFilterEnable }}</SearchLabel></template>
									<template #caption>{{ i18n.ts._earthquakeWarning.regionFilterCaption }}</template>
								</MkSwitch>
							</MkPreferenceContainer>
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
						<SearchMarker :keywords="['earthquake', 'notification', 'throttle', 'time']">
							<MkPreferenceContainer k="earthquakeWarningThrottleTime">
								<MkInput v-model="earthquakeWarningThrottleTime" type="number" step="10" :min="0">
									<template #label><SearchLabel>{{ i18n.ts._earthquakeWarning.throttleTime }}</SearchLabel></template>
									<template #caption>{{ i18n.ts._earthquakeWarning.throttleTimeCaption }}</template>
								</MkInput>
							</MkPreferenceContainer>
						</SearchMarker>

						<!-- 訓練報スキップ設定 -->
						<SearchMarker :keywords="['earthquake', 'ignore', 'training', 'test']">
							<MkPreferenceContainer k="earthquakeWarningIgnoreTraining">
								<MkSwitch v-model="earthquakeWarningIgnoreTraining">
									<template #label><SearchLabel>{{ i18n.ts._earthquakeWarning.ignoreTraining }}</SearchLabel></template>
									<template #caption>{{ i18n.ts._earthquakeWarning.ignoreTrainingCaption }}</template>
								</MkSwitch>
							</MkPreferenceContainer>
						</SearchMarker>

						<SearchMarker :keywords="['earthquake', 'report', 'filter', 'mode']">
							<MkPreferenceContainer k="earthquakeWarningReportFilterMode">
								<MkSelect v-model="earthquakeWarningReportFilterMode" :items="earthquakeWarningReportFilterModeItems">
									<template #label><SearchLabel>{{ i18n.ts._earthquakeWarning.reportFilterMode }}</SearchLabel></template>
									<template #caption>{{ i18n.ts._earthquakeWarning.reportFilterModeCaption }}</template>
								</MkSelect>
							</MkPreferenceContainer>
						</SearchMarker>

						<SearchMarker :keywords="['earthquake', 'report', 'nth', 'number']">
							<MkPreferenceContainer k="earthquakeWarningReportNumber">
								<MkInput v-model="earthquakeWarningReportNumber" type="number" :min="1" :disabled="!['nth','both'].includes(earthquakeWarningReportFilterMode)">
									<template #label><SearchLabel>{{ i18n.ts._earthquakeWarning.reportNumber }}</SearchLabel></template>
									<template #caption>{{ i18n.ts._earthquakeWarning.reportNumberCaption }}</template>
								</MkInput>
							</MkPreferenceContainer>
						</SearchMarker>

						<SearchMarker :keywords="['earthquake', 'report', 'final', 'only']">
							<MkPreferenceContainer k="earthquakeWarningFinalOnly">
								<MkSwitch v-model="earthquakeWarningFinalOnly" :disabled="!['final','both'].includes(earthquakeWarningReportFilterMode)">
									<template #label><SearchLabel>{{ i18n.ts._earthquakeWarning.finalOnly }}</SearchLabel></template>
									<template #caption>{{ i18n.ts._earthquakeWarning.finalOnlyCaption }}</template>
								</MkSwitch>
							</MkPreferenceContainer>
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
						<SearchMarker :keywords="['earthquake', 'connection', 'notify']">
							<MkPreferenceContainer k="earthquakeWarningConnectionNotify">
								<MkSwitch v-model="earthquakeWarningConnectionNotify">
									<template #label><SearchLabel>{{ i18n.ts._earthquakeWarning.connectionNotify }}</SearchLabel></template>
									<template #caption>{{ i18n.ts._earthquakeWarning.connectionNotifyCaption }}</template>
								</MkSwitch>
							</MkPreferenceContainer>
						</SearchMarker>

						<SearchMarker :keywords="['earthquake', 'log', 'level']">
							<MkPreferenceContainer k="earthquakeWarningLogLevel">
								<MkSelect v-model="earthquakeWarningLogLevel" :items="earthquakeWarningLogLevelItems">
									<template #label><SearchLabel>{{ i18n.ts._earthquakeWarning.loggingLevel }}</SearchLabel></template>
									<template #caption>{{ i18n.ts._earthquakeWarning.loggingLevelCaption }}</template>
								</MkSelect>
							</MkPreferenceContainer>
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
import MkSelect from '@/components/MkSelect.vue';
import MkInput from '@/components/MkInput.vue';
import MkButton from '@/components/MkButton.vue';
import MkFolder from '@/components/MkFolder.vue';
import FormSection from '@/components/form/section.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkMfm from '@/components/global/MkMfm.js';
import { suggestReload } from '@/utility/reload-suggest.js';
import { unisonReload } from '@/utility/unison-reload.js';
import { testEarthquakeAlert, getConnectionLogs, getDataLogs, clearAllLogs } from '@/utility/tempura-script/earthquake-warning.js';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';
import MkPreferenceContainer from '@/components/MkPreferenceContainer.vue';

// State
const regionSwitchesLabelId = useId();

const enableEarthquakeWarning = computed({
	get: () => prefer.r.enableEarthquakeWarning.value,
	set: (value) => {
		prefer.commit('enableEarthquakeWarning', value);
	},
});

const enableTsunamiWarning = prefer.model('enableTsunamiWarning');
const enableTsunamiForecastNotification = prefer.model('enableTsunamiForecastNotification');
const enableEarthquakeInfoNotification = prefer.model('enableEarthquakeInfoNotification');
const enableSpecialEqNotification = prefer.model('enableSpecialEqNotification');

const earthquakeWarningIntensity = computed({
	get: () => prefer.r.earthquakeWarningIntensity.value,
	set: (value) => {
		prefer.commit('earthquakeWarningIntensity', value);
	},
});

const enableEarthquakeWarningTts = computed({
	get: () => prefer.r.enableEarthquakeWarningTts.value,
	set: (value) => {
		prefer.commit('enableEarthquakeWarningTts', value);
	},
});

const earthquakeWarningToastDuration = computed({
	get: () => prefer.r.earthquakeWarningToastDuration.value,
	set: (value) => {
		prefer.commit('earthquakeWarningToastDuration', value);
	},
});

const earthquakeWarningTtsVoice = computed({
	get: () => prefer.r.earthquakeWarningTtsVoice.value,
	set: (value) => {
		prefer.commit('earthquakeWarningTtsVoice', value);
	},
});

const availableVoices = ref<SpeechSynthesisVoice[]>([]);

const populateVoices = () => {
	const voices = window.speechSynthesis.getVoices();
	availableVoices.value = voices.filter(v => v.lang.startsWith('ja'));
	if (availableVoices.value.length === 0) {
		availableVoices.value = voices;
	}
};

const earthquakeWarningTtsRate = computed({
	get: () => prefer.r.earthquakeWarningTtsRate.value,
	set: (value) => {
		prefer.commit('earthquakeWarningTtsRate', value);
	},
});

const earthquakeWarningNotificationStyle = computed({
	get: () => prefer.r.earthquakeWarningNotificationStyle.value,
	set: (value) => {
		prefer.commit('earthquakeWarningNotificationStyle', value);
	},
});

const earthquakeWarningSound = computed({
	get: () => prefer.r.earthquakeWarningSound.value,
	set: (value) => {
		prefer.commit('earthquakeWarningSound', value);
	},
});

const earthquakeWarningSoundType = computed({
	get: () => prefer.r.earthquakeWarningSoundType.value,
	set: (value) => {
		prefer.commit('earthquakeWarningSoundType', value);
	},
});

// 地域フィルタリング設定
const enableEarthquakeWarningRegionFilter = computed({
	get: () => prefer.r.enableEarthquakeWarningRegionFilter.value,
	set: (value) => {
		prefer.commit('enableEarthquakeWarningRegionFilter', value);
	},
});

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

// 通知抑制時間設定
const earthquakeWarningThrottleTime = computed({
	get: () => prefer.r.earthquakeWarningThrottleTime.value,
	set: (value) => {
		prefer.commit('earthquakeWarningThrottleTime', value);
	},
});

// 訓練報スキップ設定
const earthquakeWarningIgnoreTraining = computed({
	get: () => prefer.r.earthquakeWarningIgnoreTraining.value,
	set: (value) => {
		prefer.commit('earthquakeWarningIgnoreTraining', value);
	},
});

// 接続通知設定
const earthquakeWarningConnectionNotify = computed({
	get: () => prefer.r.earthquakeWarningConnectionNotify.value,
	set: (value) => {
		prefer.commit('earthquakeWarningConnectionNotify', value);
	},
});

// ログレベル設定
const earthquakeWarningLogLevel = computed({
	get: () => prefer.r.earthquakeWarningLogLevel.value,
	set: (value) => {
		prefer.commit('earthquakeWarningLogLevel', value);
	},
});

// 新しい報告フィルタリング設定
const earthquakeWarningReportFilterMode = computed({
	get: () => prefer.r.earthquakeWarningReportFilterMode.value,
	set: (value) => {
		prefer.commit('earthquakeWarningReportFilterMode', value);
	},
});

const earthquakeWarningReportNumber = computed({
	get: () => prefer.r.earthquakeWarningReportNumber.value,
	set: (value) => {
		prefer.commit('earthquakeWarningReportNumber', value);
	},
});

const earthquakeWarningFinalOnly = computed({
	get: () => prefer.r.earthquakeWarningFinalOnly.value,
	set: (value) => {
		prefer.commit('earthquakeWarningFinalOnly', value);
	},
});

const earthquakeWarningIntensityItems = computed(() => [
	{ value: '1', label: i18n.tsx._earthquakeWarning.shindo({ shindo: 1 }) },
	{ value: '2', label: i18n.tsx._earthquakeWarning.shindo({ shindo: 2 }) },
	{ value: '3', label: i18n.tsx._earthquakeWarning.shindo({ shindo: 3 }) },
	{ value: '4', label: i18n.tsx._earthquakeWarning.shindo({ shindo: 4 }) },
	{ value: '5-', label: i18n.tsx._earthquakeWarning.shindo({ shindo: '5-' }) },
	{ value: '5+', label: i18n.tsx._earthquakeWarning.shindo({ shindo: '5+' }) },
	{ value: '6-', label: i18n.tsx._earthquakeWarning.shindo({ shindo: '6-' }) },
	{ value: '6+', label: i18n.tsx._earthquakeWarning.shindo({ shindo: '6+' }) },
	{ value: '7', label: i18n.tsx._earthquakeWarning.shindo({ shindo: 7 }) },
]);

const earthquakeWarningNotificationStyleItems = computed(() => [
	{ value: 'simple', label: i18n.ts._earthquakeWarning.notificationStyleSimple },
	{ value: 'standard', label: i18n.ts._earthquakeWarning.notificationStyleStandard },
	{ value: 'detailed', label: i18n.ts._earthquakeWarning.notificationStyleDetailed },
]);

const earthquakeWarningSoundTypeItems = computed(() => [
	{ value: 'auto', label: i18n.ts._earthquakeWarning.soundTypeAuto },
	{ value: 'eew', label: i18n.ts._earthquakeWarning.soundTypeEew },
	{ value: 'info', label: i18n.ts._earthquakeWarning.soundTypeInfo },
]);

const earthquakeWarningTtsVoiceItems = computed(() => [
	{ value: null, label: i18n.ts._earthquakeWarning.ttsVoiceDefault },
	...availableVoices.value.map((voice) => {
		const displayName = voice.name ?? voice.voiceURI ?? voice.lang;
		return {
			value: voice.voiceURI,
			label: `${displayName} (${voice.lang})`,
		};
	}),
]);

const earthquakeWarningReportFilterModeItems = computed(() => [
	{ value: 'any', label: i18n.ts._earthquakeWarning.reportFilterModeAny },
	{ value: 'nth', label: i18n.ts._earthquakeWarning.reportFilterModeNth },
	{ value: 'final', label: i18n.ts._earthquakeWarning.reportFilterModeFinal },
	{ value: 'both', label: i18n.ts._earthquakeWarning.reportFilterModeBoth },
]);

const earthquakeWarningLogLevelItems = computed(() => [
	{ value: 'none', label: i18n.ts._earthquakeWarning.loggingLevelNone },
	{ value: 'basic', label: i18n.ts._earthquakeWarning.loggingLevelBasic },
	{ value: 'detailed', label: i18n.ts._earthquakeWarning.loggingLevelDetailed },
]);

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
const needsReloadForEarthquakeWarning = computed(() => enableEarthquakeWarning.value !== startupEnableEarthquakeWarning);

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
