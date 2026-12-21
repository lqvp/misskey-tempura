<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<SearchMarker v-slot="slotProps" markerId="tempuraAdminUserExperience" :keywords="['user', 'experience', 'notification', 'recommended', 'preferences', 'settings', 'onboarding']">
	<CategoryFolder :shouldOpen="Boolean(slotProps.isParentOfTarget) || isCategoryTarget">
		<template #icon><SearchIcon><i class="ti ti-adjustments-star"></i></SearchIcon></template>
		<template #label><SearchLabel>{{ i18n.ts._tempuraAdmin.groupUserExperience }}</SearchLabel></template>

		<div class="_gaps_m">
			<SearchMarker :label="i18n.ts.persistNotificationsToDb" icon="ti ti-bell" :keywords="['notification', 'persist', 'database', 'redis', 'postgresql']">
				<NotificationPersistenceSettings :meta="meta"/>
			</SearchMarker>
			<SearchMarker :label="i18n.ts._serverRecommendedPreferences.title" :keywords="['recommended', 'preferences', 'settings', 'preset']">
				<RecommendedPreferencesSettings :meta="meta"/>
			</SearchMarker>
			<SearchMarker :label="i18n.ts._serverExtensions.title" :keywords="['server', 'extension', 'css', 'plugin', 'catalog']">
				<ServerExtensionsSettings :meta="meta"/>
			</SearchMarker>
		</div>
	</CategoryFolder>
</SearchMarker>
</template>

<script lang="ts" setup>
import NotificationPersistenceSettings from '../sections/NotificationPersistenceSettings.vue';
import RecommendedPreferencesSettings from '../sections/RecommendedPreferencesSettings.vue';
import ServerExtensionsSettings from '../sections/ServerExtensionsSettings.vue';
import CategoryFolder from '../CategoryFolder.vue';
import { useIsCategorySearchTarget } from './use-category-target.js';
import type * as Misskey from 'misskey-js';
import { i18n } from '@/i18n.js';

defineProps<{
	meta: Misskey.Endpoints['admin/meta']['res'];
}>();

const isCategoryTarget = useIsCategorySearchTarget('tempuraAdminUserExperience');
</script>
