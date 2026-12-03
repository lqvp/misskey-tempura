<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<SearchMarker markerId="tempura-settings-timeline" :inlining="['tempura-settings-root']" path="/settings/tempura-settings" :keywords="['timeline', 'feed', 'view', 'display']" :children="timelineChildMarkerIds">
	<MkFolder>
		<template #icon><i class="ti ti-timeline"></i></template>
		<template #label><SearchLabel>{{ i18n.ts.__TL_conf.hideTimelineLabel }}</SearchLabel></template>
		<div class="_gaps_m">
			<FormSection first>
				<template #label><SearchLabel>{{ i18n.ts._tempuraSettings.timelineHide }}</SearchLabel></template>
				<div class="_gaps_m">
					<div class="_buttons">
						<MkButton inline @click="toggleAllHidden(true)"><i class="ti ti-check"></i> <SearchLabel>{{ i18n.ts.enableAll }}</SearchLabel></MkButton>
						<MkButton inline @click="toggleAllHidden(false)"><i class="ti ti-x"></i> <SearchLabel>{{ i18n.ts.disableAll }}</SearchLabel></MkButton>
					</div>
					<TempuraPreferenceField
						v-for="field in tempuraTimelineHidePreferenceFields"
						:key="field.key"
						:field="field"
					/>
				</div>
			</FormSection>

			<FormSection>
				<template #label><SearchLabel>{{ i18n.ts._tempuraSettings.timelineRecord }}</SearchLabel></template>
				<TempuraPreferenceField
					v-for="field in tempuraTimelineRecordPreferenceFields"
					:key="field.key"
					:field="field"
				/>
			</FormSection>
		</div>
	</MkFolder>
</SearchMarker>
</template>

<script lang="ts" setup>
import MkFolder from '@/components/MkFolder.vue';
import MkButton from '@/components/MkButton.vue';
import FormSection from '@/components/form/section.vue';
import { prefer } from '@/preferences.js';
import { i18n } from '@/i18n.js';
import TempuraPreferenceField from './components/TempuraPreferenceField.vue';
import {
	getTempuraPreferenceChildMarkerIds,
	tempuraTimelineHidePreferenceFields,
	tempuraTimelinePreferenceFields,
	tempuraTimelineRecordPreferenceFields,
} from './preference-registry.js';

const timelineChildMarkerIds = getTempuraPreferenceChildMarkerIds('tempura-settings-timeline', [...tempuraTimelinePreferenceFields]);

function toggleAllHidden(value: boolean) {
	for (const field of tempuraTimelineHidePreferenceFields) {
		prefer.commit(field.key, value);
	}
}
</script>
