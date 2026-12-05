<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkModalWindow
	ref="dialog"
	:width="600"
	:height="650"
	@close="later"
	@closed="emit('closed')"
>
	<template #header><i class="ti ti-adjustments-star"></i> {{ i18n.ts._serverRecommendedPreferences.updateAvailableTitle }}</template>

	<div class="_spacer" style="--MI_SPACER-min: 16px; --MI_SPACER-max: 24px;">
		<div class="_gaps_m">
			<div>{{ i18n.ts._serverRecommendedPreferences.updateAvailableDescription }}</div>
			<MkServerRecommendedPreferences v-model="selectedKeys" :entries="entries"/>
		</div>
	</div>

	<template #footer>
		<div class="_buttonsCenter" style="padding: 12px;">
			<MkButton rounded @click="later">{{ i18n.ts._serverRecommendedPreferences.later }}</MkButton>
			<MkButton rounded @click="neverShow">{{ i18n.ts._serverRecommendedPreferences.neverShow }}</MkButton>
			<MkButton primary rounded gradate :disabled="selectedKeys.length === 0" @click="applySelected">{{ i18n.ts._serverRecommendedPreferences.applySelected }}</MkButton>
		</div>
	</template>
</MkModalWindow>
</template>

<script lang="ts" setup>
import { ref, useTemplateRef } from 'vue';
import MkButton from '@/components/MkButton.vue';
import MkModalWindow from '@/components/MkModalWindow.vue';
import MkServerRecommendedPreferences from '@tempura/frontend/components/MkServerRecommendedPreferences.vue';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import {
	applyServerRecommendedPreferences,
	dismissServerRecommendedPreferences,
	getDifferingServerRecommendedPreferences,
} from '@tempura/frontend/utility/server-recommended-preferences.js';

const props = defineProps<{
	hash: string;
}>();

const emit = defineEmits<{
	(ev: 'closed'): void;
}>();

const dialog = useTemplateRef('dialog');
const entries = getDifferingServerRecommendedPreferences();
const selectedKeys = ref<string[]>(entries.map(x => x.key));

function close() {
	dialog.value?.close();
}

function later() {
	close();
}

function neverShow() {
	dismissServerRecommendedPreferences(props.hash);
	close();
}

function applySelected() {
	applyServerRecommendedPreferences(entries.filter(x => selectedKeys.value.includes(x.key)));
	dismissServerRecommendedPreferences(props.hash);
	os.toast(i18n.ts._serverRecommendedPreferences.applied);
	close();
}
</script>
