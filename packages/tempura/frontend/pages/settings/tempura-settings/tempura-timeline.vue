<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<SearchMarker markerId="tempura-settings-timeline" :inlining="['tempura-settings-root']" path="/settings/tempura-settings" :keywords="['timeline', 'feed', 'view', 'display']">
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
					<SearchMarker markerId="tempura-preference-hideLocalTimeLine" data-in-app-search-marker-id="tempura-preference-hideLocalTimeLine" :label="i18n.ts.__TL_conf.hideLocalTimeLine" :keywords="['local', 'timeline', 'hide']">
						<TempuraPreferenceField :field="hideLocalTimeLineField"/>
					</SearchMarker>

					<SearchMarker markerId="tempura-preference-hideSocialTimeLine" data-in-app-search-marker-id="tempura-preference-hideSocialTimeLine" :label="i18n.ts.__TL_conf.hideSocialTimeLine" :keywords="['social', 'timeline', 'hide']">
						<TempuraPreferenceField :field="hideSocialTimeLineField"/>
					</SearchMarker>

					<SearchMarker markerId="tempura-preference-hideGlobalTimeLine" data-in-app-search-marker-id="tempura-preference-hideGlobalTimeLine" :label="i18n.ts.__TL_conf.hideGlobalTimeLine" :keywords="['global', 'timeline', 'hide']">
						<TempuraPreferenceField :field="hideGlobalTimeLineField"/>
					</SearchMarker>

					<SearchMarker markerId="tempura-preference-hideLists" data-in-app-search-marker-id="tempura-preference-hideLists" :label="i18n.ts.__TL_conf.hideLists" :keywords="['lists', 'hide']">
						<TempuraPreferenceField :field="hideListsField"/>
					</SearchMarker>

					<SearchMarker markerId="tempura-preference-hideAntennas" data-in-app-search-marker-id="tempura-preference-hideAntennas" :label="i18n.ts.__TL_conf.hideAntennas" :keywords="['antennas', 'hide']">
						<TempuraPreferenceField :field="hideAntennasField"/>
					</SearchMarker>

					<SearchMarker markerId="tempura-preference-hideChannel" data-in-app-search-marker-id="tempura-preference-hideChannel" :label="i18n.ts.__TL_conf.hideChannel" :keywords="['channel', 'hide']">
						<TempuraPreferenceField :field="hideChannelField"/>
					</SearchMarker>
				</div>
			</FormSection>

			<FormSection>
				<template #label><SearchLabel>{{ i18n.ts._tempuraSettings.timelineRecord }}</SearchLabel></template>
				<SearchMarker markerId="tempura-preference-enableViewedRenotes" data-in-app-search-marker-id="tempura-preference-enableViewedRenotes" :label="i18n.ts._enableViewedRenotes.title" :keywords="['viewed', 'renotes', 'enable']">
					<TempuraPreferenceField :field="enableViewedRenotesField"/>
				</SearchMarker>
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
import TempuraPreferenceField from '@tempura/frontend/pages/settings/tempura-settings/components/TempuraPreferenceField.vue';
import { tempuraTimelineHidePreferenceFields, tempuraTimelineRecordPreferenceFields } from '@tempura/frontend/pages/settings/tempura-settings/preference-registry.js';

const [
	hideLocalTimeLineField,
	hideSocialTimeLineField,
	hideGlobalTimeLineField,
	hideListsField,
	hideAntennasField,
	hideChannelField,
] = tempuraTimelineHidePreferenceFields;
const [enableViewedRenotesField] = tempuraTimelineRecordPreferenceFields;

function toggleAllHidden(value: boolean) {
	for (const field of tempuraTimelineHidePreferenceFields) {
		prefer.commit(field.key, value);
	}
}
</script>
