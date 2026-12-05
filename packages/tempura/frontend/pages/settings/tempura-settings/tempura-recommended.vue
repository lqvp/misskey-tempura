<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkFolder>
	<template #icon><i class="ti ti-adjustments-star"></i></template>
	<template #label><SearchLabel>{{ i18n.ts._serverRecommendedPreferences.title }}</SearchLabel></template>

	<div class="_gaps_m">
		<div>{{ i18n.ts._serverRecommendedPreferences.description }}</div>
		<MkInfo v-if="entries.length === 0">{{ i18n.ts._serverRecommendedPreferences.noItems }}</MkInfo>
		<MkInfo v-else-if="differingEntries.length === 0">{{ i18n.ts._serverRecommendedPreferences.unchanged }}</MkInfo>
		<template v-else>
			<MkServerRecommendedPreferences v-model="selectedKeys" :entries="entries"/>
			<div class="_buttonsCenter">
				<MkButton primary rounded :disabled="selectedKeys.length === 0" @click="applySelected">{{ i18n.ts._serverRecommendedPreferences.applySelected }}</MkButton>
			</div>
		</template>
	</div>
</MkFolder>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkButton from '@/components/MkButton.vue';
import MkFolder from '@/components/MkFolder.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkServerRecommendedPreferences from '@tempura/frontend/components/MkServerRecommendedPreferences.vue';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import {
	applyServerRecommendedPreferences,
	getDifferingServerRecommendedPreferences,
	getServerRecommendedPreferences,
} from '@tempura/frontend/utility/server-recommended-preferences.js';

const entries = getServerRecommendedPreferences();
const differingEntries = computed(() => getDifferingServerRecommendedPreferences(entries));
const selectedKeys = ref<string[]>(differingEntries.value.map(x => x.key));

function applySelected() {
	applyServerRecommendedPreferences(entries.filter(x => selectedKeys.value.includes(x.key)));
	os.toast(i18n.ts._serverRecommendedPreferences.applied);
}
</script>
