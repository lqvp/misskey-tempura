<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkModalWindow
	ref="dialog"
	:width="650"
	:height="650"
	@close="dialog?.close()"
	@closed="emit('closed')"
>
	<template #header><i class="ti ti-download"></i> {{ i18n.ts.install }}</template>

	<div class="_spacer" style="--MI_SPACER-min: 16px; --MI_SPACER-max: 24px;">
		<MkExtensionInstaller :extension="extension" @confirm="confirm" @cancel="cancel"/>
	</div>
</MkModalWindow>
</template>

<script lang="ts" setup>
import { useTemplateRef } from 'vue';
import MkExtensionInstaller from '@/components/MkExtensionInstaller.vue';
import type { Extension } from '@/components/MkExtensionInstaller.vue';
import MkModalWindow from '@/components/MkModalWindow.vue';
import { i18n } from '@/i18n.js';

defineProps<{
	extension: Extension;
}>();

const emit = defineEmits<{
	(ev: 'closed'): void;
	(ev: 'confirm'): void;
}>();

const dialog = useTemplateRef('dialog');

function confirm() {
	emit('confirm');
	dialog.value?.close();
}

function cancel() {
	dialog.value?.close();
}
</script>
