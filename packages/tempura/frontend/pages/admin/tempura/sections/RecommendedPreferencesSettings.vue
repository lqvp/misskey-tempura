<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkFolder>
	<template #icon><i class="ti ti-adjustments-star"></i></template>
	<template #label>{{ i18n.ts._serverRecommendedPreferences.title }}<span class="_beta">{{ i18n.ts.originalFeature }}</span></template>

	<div class="_gaps">
		<MkInfo>{{ i18n.ts._serverRecommendedPreferences.adminDescription }}</MkInfo>
		<MkInfo warn>{{ i18n.ts._serverRecommendedPreferences.publicWarning }}</MkInfo>

		<div class="_buttons">
			<MkButton rounded @click="applyPreset"><i class="ti ti-sparkles"></i> {{ i18n.ts._serverRecommendedPreferences.applyPreset }}</MkButton>
			<MkButton primary rounded @click="save"><i class="ti ti-device-floppy"></i> {{ i18n.ts.save }}</MkButton>
		</div>

		<div class="_gaps_s">
			<MkSelect v-model="selectedKey" :items="keyItems">
				<template #label>{{ i18n.ts._serverRecommendedPreferences.add }}</template>
			</MkSelect>
			<MkButton :disabled="selectedKey == null" rounded @click="addSelected"><i class="ti ti-plus"></i> {{ i18n.ts._serverRecommendedPreferences.add }}</MkButton>
		</div>

		<MkInfo v-if="entries.length === 0">{{ i18n.ts._serverRecommendedPreferences.noItems }}</MkInfo>

		<div v-for="entry in entries" :key="entry.key" class="_panel _gaps_s" style="padding: 16px;">
			<div style="display: flex; align-items: center; gap: 8px;">
				<b>{{ catalogItemOf(entry.key)?.label() ?? entry.key }}</b>
				<MkButton iconOnly rounded small danger style="margin-left: auto;" @click="remove(entry.key)"><i class="ti ti-trash"></i></MkButton>
			</div>
			<div v-if="catalogItemOf(entry.key)?.caption" style="font-size: 85%; opacity: 0.8;">{{ catalogItemOf(entry.key)?.caption?.() }}</div>

			<MkSwitch
				v-if="catalogItemOf(entry.key)?.control === 'switch'"
				:modelValue="entry.value === true"
				@update:modelValue="entry.value = $event"
			>
				{{ catalogItemOf(entry.key)?.label() }}
			</MkSwitch>
			<MkSelect
				v-else-if="catalogItemOf(entry.key)?.control === 'select'"
				:modelValue="selectValueOf(entry.value)"
				:items="selectItemsOf(entry.key)"
				@update:modelValue="entry.value = $event"
			/>
			<MkInput
				v-else-if="catalogItemOf(entry.key)?.control === 'number'"
				:modelValue="typeof entry.value === 'number' ? entry.value : null"
				type="number"
				:nullableNumber="true"
				:min="1"
				:step="1"
				@update:modelValue="entry.value = $event"
			/>
			<MkTextarea
				v-else-if="catalogItemOf(entry.key)?.control === 'textarea'"
				:modelValue="typeof entry.value === 'string' ? entry.value : null"
				@update:modelValue="entry.value = $event === '' ? null : $event"
			/>
			<MkInput
				v-else
				:modelValue="typeof entry.value === 'string' ? entry.value : null"
				@update:modelValue="entry.value = $event"
			/>
		</div>
	</div>
</MkFolder>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import * as Misskey from 'misskey-js';
import type { ServerRecommendedPreferenceKey, ServerRecommendedPreferenceValue } from '@tempura/frontend/utility/server-recommended-preferences.js';
import MkButton from '@/components/MkButton.vue';
import MkFolder from '@/components/MkFolder.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkInput from '@/components/MkInput.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import MkTextarea from '@/components/MkTextarea.vue';
import { i18n } from '@/i18n.js';
import { fetchInstance } from '@/instance.js';
import * as os from '@/os.js';
import { PREF_DEF } from '@/preferences/def.js';
import {
	getServerRecommendedPreferenceCatalogItem,
	serverRecommendedPreferenceCatalog,
	validateServerRecommendedPreferences,
	
} from '@tempura/frontend/utility/server-recommended-preferences.js';

type Entry = {
	key: ServerRecommendedPreferenceKey;
	value: ServerRecommendedPreferenceValue;
};

const props = defineProps<{ meta: Misskey.Endpoints['admin/meta']['res'] }>();

const entries = ref<Entry[]>(validateServerRecommendedPreferences(props.meta.recommendedClientPreferences));
const selectedKey = ref<ServerRecommendedPreferenceKey | null>(null);

const keyItems = computed(() => serverRecommendedPreferenceCatalog.map(x => ({
	value: x.key,
	label: x.label(),
})));

function catalogItemOf(key: string) {
	return getServerRecommendedPreferenceCatalogItem(key);
}

function selectValueOf(value: ServerRecommendedPreferenceValue): string | number | null {
	return typeof value === 'boolean' ? null : value;
}

function selectItemsOf(key: string) {
	return (catalogItemOf(key)?.options ?? []).flatMap(x => typeof x.value === 'boolean' ? [] : [{
		value: x.value,
		label: x.label(),
	}]);
}

function defaultValueOf(key: ServerRecommendedPreferenceKey): ServerRecommendedPreferenceValue {
	const defaultValue = PREF_DEF[key].default;
	return defaultValue as ServerRecommendedPreferenceValue;
}

function addSelected() {
	if (selectedKey.value == null || entries.value.some(x => x.key === selectedKey.value)) return;
	entries.value.push({
		key: selectedKey.value,
		value: defaultValueOf(selectedKey.value),
	});
	selectedKey.value = null;
}

function remove(key: ServerRecommendedPreferenceKey) {
	entries.value = entries.value.filter(x => x.key !== key);
}

async function applyPreset() {
	const { canceled } = await os.confirm({
		type: 'warning',
		text: i18n.ts._serverRecommendedPreferences.applyPresetConfirm,
	});
	if (canceled) return;

	for (const item of serverRecommendedPreferenceCatalog) {
		if (item.presetValue === undefined) continue;
		const index = entries.value.findIndex(x => x.key === item.key);
		if (index === -1) {
			entries.value.push({ key: item.key, value: item.presetValue });
		} else {
			entries.value[index].value = item.presetValue;
		}
	}
}

function save() {
	os.apiWithDialog('admin/update-meta', {
		recommendedClientPreferences: entries.value,
	}, undefined).then(() => {
		fetchInstance(true);
	});
}
</script>
