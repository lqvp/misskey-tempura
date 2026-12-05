<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkPreferenceContainer v-if="visible" :k="field.key">
	<MkSwitch v-if="field.control === 'switch'" v-model="booleanModel" :disabled="disabled">
		<template #label>{{ label }}</template>
		<template v-if="caption" #caption>{{ caption }}</template>
	</MkSwitch>

	<MkSelect v-else-if="field.control === 'select'" v-model="selectModel" :items="selectItems" :disabled="disabled">
		<template #label>{{ label }}</template>
		<template v-if="caption" #caption>{{ caption }}</template>
	</MkSelect>

	<MkInput v-else v-model="numberModel" type="number" v-bind="numberInputProps" :disabled="disabled">
		<template #label>{{ label }}</template>
		<template v-if="caption" #caption>{{ caption }}</template>
	</MkInput>
</MkPreferenceContainer>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import type { Ref } from 'vue';
import MkSwitch from '@/components/MkSwitch.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkInput from '@/components/MkInput.vue';
import MkPreferenceContainer from '@/components/MkPreferenceContainer.vue';
import { prefer } from '@/preferences.js';
import type { OptionValue } from '@/types/option-value.js';
import { matchesTempuraPreferenceConditions } from '@tempura/frontend/pages/settings/tempura-settings/preference-registry.js';
import type {
	AnyTempuraPreferenceField,
	TempuraPreferenceKey,
	TempuraPreferenceSelectItemsAppender,
	TempuraPreferenceValue,
} from '@tempura/frontend/pages/settings/tempura-settings/preference-registry.js';

const props = defineProps<{
	field: AnyTempuraPreferenceField;
	selectItemsAppenders?: Partial<Record<TempuraPreferenceKey, TempuraPreferenceSelectItemsAppender>>;
}>();

function getPreferenceValue<K extends TempuraPreferenceKey>(key: K): TempuraPreferenceValue<K> {
	return prefer.r[key].value;
}

const preferenceModel = prefer.model(props.field.key);
const booleanModel = preferenceModel as Ref<boolean>;
const selectModel = preferenceModel as Ref<OptionValue>;
const numberModel = preferenceModel as Ref<number | null>;

const label = computed(() => props.field.label());
const caption = computed(() => props.field.caption?.() ?? null);
const visible = computed(() => matchesTempuraPreferenceConditions(props.field.visibleWhen, getPreferenceValue));
const disabled = computed(() => props.field.disabledWhen != null && matchesTempuraPreferenceConditions(props.field.disabledWhen, getPreferenceValue));

const selectItems = computed(() => {
	if (props.field.control !== 'select') return [];

	const staticItems = props.field.items.map((item) => ({
		value: item.value as OptionValue,
		label: item.label(),
	}));
	const appendedItems = props.selectItemsAppenders?.[props.field.key]?.() ?? [];
	return [...staticItems, ...appendedItems];
});

const numberInputProps = computed(() => {
	if (props.field.control !== 'number') return {};
	return {
		step: props.field.step,
		min: props.field.min,
		max: props.field.max,
	};
});
</script>
