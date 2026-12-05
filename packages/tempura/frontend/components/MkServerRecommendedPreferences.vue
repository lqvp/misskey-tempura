<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="_gaps_m">
	<div v-if="entries.length > 0" class="_buttons">
		<MkButton small rounded @click="selectAll">{{ i18n.ts._serverRecommendedPreferences.selectAll }}</MkButton>
		<MkButton small rounded @click="selectedKeys = []">{{ i18n.ts._serverRecommendedPreferences.deselectAll }}</MkButton>
	</div>
	<MkInfo v-if="entries.length === 0">{{ i18n.ts._serverRecommendedPreferences.noItems }}</MkInfo>
	<div v-for="entry in entries" :key="entry.key" :class="$style.item">
		<MkCheckbox v-model="selectedKeys" :value="entry.key">
			{{ getServerRecommendedPreferenceCatalogItem(entry.key)?.label() ?? entry.key }}
		</MkCheckbox>
		<div :class="$style.detail">
			<div v-if="getServerRecommendedPreferenceCatalogItem(entry.key)?.caption" :class="$style.caption">
				{{ getServerRecommendedPreferenceCatalogItem(entry.key)?.caption?.() }}
			</div>
			<div :class="$style.values">
				<span>{{ i18n.ts._serverRecommendedPreferences.recommendedValue }}: {{ formatServerRecommendedPreferenceValue(entry) }}</span>
				<span>{{ i18n.ts._serverRecommendedPreferences.currentValue }}: {{ formatServerRecommendedPreferenceValue(entry, prefer.s[entry.key]) }}</span>
			</div>
		</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import type { ValidServerRecommendedPreference } from '@tempura/frontend/utility/server-recommended-preferences.js';
import MkButton from '@/components/MkButton.vue';
import MkCheckbox from '@tempura/frontend/components/MkCheckbox.vue';
import MkInfo from '@/components/MkInfo.vue';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';
import {
	formatServerRecommendedPreferenceValue,
	getServerRecommendedPreferenceCatalogItem,
	
} from '@tempura/frontend/utility/server-recommended-preferences.js';

const props = defineProps<{
	entries: ValidServerRecommendedPreference[];
}>();

const selectedKeys = defineModel<string[]>({ required: true });

function selectAll() {
	selectedKeys.value = props.entries.map(x => x.key);
}
</script>

<style lang="scss" module>
.item {
	display: flex;
	flex-direction: column;
	gap: 6px;
	padding: 10px 0;
	border-bottom: solid 0.5px var(--MI_THEME-divider);

	&:last-child {
		border-bottom: none;
	}
}

.detail {
	padding-left: 32px;
	font-size: 85%;
}

.caption {
	margin-bottom: 4px;
	opacity: 0.8;
}

.values {
	display: flex;
	flex-direction: column;
	gap: 2px;
	overflow-wrap: anywhere;
	color: var(--MI_THEME-fg);
	opacity: 0.75;
}
</style>
