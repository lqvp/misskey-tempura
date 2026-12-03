<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<SearchMarker v-if="visible" :markerId="markerId" :keywords="keywords" :data-in-app-search-marker-id="markerId">
	<TempuraPreferenceControl :field="field" :selectItemsAppenders="selectItemsAppenders"/>
	<div v-if="childrenVisible" :class="field.childrenContainerClass ?? '_gaps_m'">
		<template v-for="child in field.children ?? []" :key="child.key">
			<TempuraPreferenceField
				v-if="child.search !== false"
				:field="child"
				:selectItemsAppenders="selectItemsAppenders"
			/>
			<TempuraPreferenceControl
				v-else
				:field="child"
				:selectItemsAppenders="selectItemsAppenders"
			/>
		</template>
	</div>
</SearchMarker>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { prefer } from '@/preferences.js';
import {
	getTempuraPreferenceSearchMarkerId,
	matchesTempuraPreferenceConditions,
} from '../preference-registry.js';
import type {
	AnyTempuraPreferenceField,
	TempuraPreferenceKey,
	TempuraPreferenceSelectItemsAppender,
	TempuraPreferenceValue,
} from '../preference-registry.js';
import TempuraPreferenceControl from './TempuraPreferenceControl.vue';

const props = defineProps<{
	field: AnyTempuraPreferenceField;
	selectItemsAppenders?: Partial<Record<TempuraPreferenceKey, TempuraPreferenceSelectItemsAppender>>;
}>();

function getPreferenceValue<K extends TempuraPreferenceKey>(key: K): TempuraPreferenceValue<K> {
	return prefer.r[key].value;
}

const visible = computed(() => matchesTempuraPreferenceConditions(props.field.visibleWhen, getPreferenceValue));
const markerId = computed(() => {
	if (props.field.search === false) return `tempura-preference-${String(props.field.key)}`;
	return getTempuraPreferenceSearchMarkerId(props.field);
});
const keywords = computed(() => props.field.search === false ? [] : [...props.field.search.keywords]);
const childrenVisible = computed(() => {
	if (props.field.children == null || props.field.children.length === 0) return false;
	return matchesTempuraPreferenceConditions(props.field.childrenVisibleWhen, getPreferenceValue);
});
</script>
