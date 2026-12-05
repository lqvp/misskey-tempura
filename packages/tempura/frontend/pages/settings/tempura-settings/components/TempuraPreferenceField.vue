<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<TempuraPreferenceControl v-if="visible" :field="field" :selectItemsAppenders="selectItemsAppenders"/>
<div v-if="visible && childrenVisible" :class="field.childrenContainerClass ?? '_gaps_m'">
	<TempuraPreferenceField
		v-for="child in field.children ?? []"
		:key="child.key"
		:field="child"
		:selectItemsAppenders="selectItemsAppenders"
	/>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { prefer } from '@/preferences.js';
import { matchesTempuraPreferenceConditions } from '@tempura/frontend/pages/settings/tempura-settings/preference-registry.js';
import type {
	AnyTempuraPreferenceField,
	TempuraPreferenceKey,
	TempuraPreferenceSelectItemsAppender,
	TempuraPreferenceValue,
} from '@tempura/frontend/pages/settings/tempura-settings/preference-registry.js';
import TempuraPreferenceControl from '@tempura/frontend/pages/settings/tempura-settings/components/TempuraPreferenceControl.vue';

const props = defineProps<{
	field: AnyTempuraPreferenceField;
	selectItemsAppenders?: Partial<Record<TempuraPreferenceKey, TempuraPreferenceSelectItemsAppender>>;
}>();

function getPreferenceValue<K extends TempuraPreferenceKey>(key: K): TempuraPreferenceValue<K> {
	return prefer.r[key].value;
}

const visible = computed(() => matchesTempuraPreferenceConditions(props.field.visibleWhen, getPreferenceValue));
const childrenVisible = computed(() => {
	if (props.field.children == null || props.field.children.length === 0) return false;
	return matchesTempuraPreferenceConditions(props.field.childrenVisibleWhen, getPreferenceValue);
});
</script>
