<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<SearchMarker v-slot="slotProps" markerId="tempuraAdminAppearance" :keywords="['appearance', 'entrance', 'branding', 'splash', 'background', 'cursor', 'icon', 'stats', 'offline', 'blocked']">
	<CategoryFolder :shouldOpen="Boolean(slotProps.isParentOfTarget) || isCategoryTarget">
		<template #icon><SearchIcon><i class="ti ti-palette"></i></SearchIcon></template>
		<template #label><SearchLabel>{{ i18n.ts._tempuraAdmin.groupAppearance }}</SearchLabel></template>

		<div class="_gaps_m">
			<SearchMarker :label="i18n.ts._serverSettings.enableLongIconUrl" :keywords="['long', 'icon', 'url', 'logo', i18n.ts._serverSettings.longIconUrl]">
				<LongIconUrl :meta="meta"/>
			</SearchMarker>
			<SearchMarker :label="i18n.ts.customSplashText" :keywords="['splash', 'loading', 'text', 'custom']">
				<CustomSplashText :meta="meta"/>
			</SearchMarker>
			<SearchMarker :label="i18n.ts._entrance.title" icon="ti ti-door-enter" :keywords="['entrance', 'landing', 'dashboard', 'home']">
				<EntranceSettings :meta="meta"/>
			</SearchMarker>
			<SearchMarker label="はなみすきー風LP" icon="ti ti-flower" :keywords="['hana', 'hanamisskey', 'lp', 'entrance', 'landing']">
				<HanaEntranceSettings :meta="meta"/>
			</SearchMarker>
			<SearchMarker :label="i18n.ts.backgroundImageUrls" icon="ti ti-photo" :keywords="['background', 'image', 'wallpaper', 'url']">
				<BackgroundImages :meta="meta"/>
			</SearchMarker>
			<SearchMarker :label="i18n.ts._customCursor.title" icon="ti ti-pointer" :keywords="['cursor', 'custom', 'mouse']">
				<CustomCursor :meta="meta"/>
			</SearchMarker>
			<SearchMarker :label="i18n.ts.youBlocked" icon="ti ti-ban" :keywords="['blocked', 'image', 'error', 'illustration']">
				<BlockedUserImageSettings :meta="meta"/>
			</SearchMarker>
			<SearchMarker :label="i18n.ts._serverStats.title" icon="ti ti-server-2" :keywords="['server', 'stats', 'cpu', 'memory', 'disk', 'info']">
				<ServerStatsSettings :meta="meta"/>
			</SearchMarker>
			<SearchMarker :label="i18n.ts._offlinePageSetting.title" icon="ti ti-wifi-off" :keywords="['offline', 'page', 'error', 'serviceworker', 'message']">
				<OfflinePageSettings :meta="meta"/>
			</SearchMarker>
		</div>
	</CategoryFolder>
</SearchMarker>
</template>

<script lang="ts" setup>
import LongIconUrl from '@tempura/frontend/pages/admin/tempura/sections/LongIconUrl.vue';
import CustomSplashText from '@tempura/frontend/pages/admin/tempura/sections/CustomSplashText.vue';
import EntranceSettings from '@tempura/frontend/pages/admin/tempura/sections/EntranceSettings.vue';
import HanaEntranceSettings from '@tempura/frontend/pages/admin/tempura/sections/HanaEntranceSettings.vue';
import BackgroundImages from '@tempura/frontend/pages/admin/tempura/sections/BackgroundImages.vue';
import CustomCursor from '@tempura/frontend/pages/admin/tempura/sections/CustomCursor.vue';
import BlockedUserImageSettings from '@tempura/frontend/pages/admin/tempura/sections/BlockedUserImageSettings.vue';
import ServerStatsSettings from '@tempura/frontend/pages/admin/tempura/sections/ServerStatsSettings.vue';
import OfflinePageSettings from '@tempura/frontend/pages/admin/tempura/sections/OfflinePageSettings.vue';
import CategoryFolder from '@tempura/frontend/pages/admin/tempura/CategoryFolder.vue';
import { useIsCategorySearchTarget } from '@tempura/frontend/pages/admin/tempura/categories/use-category-target.js';
import type * as Misskey from 'misskey-js';
import { i18n } from '@/i18n.js';

defineProps<{
	meta: Misskey.Endpoints['admin/meta']['res'];
}>();

const isCategoryTarget = useIsCategorySearchTarget('tempuraAdminAppearance');
</script>
