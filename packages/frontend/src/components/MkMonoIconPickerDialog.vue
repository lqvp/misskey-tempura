<!--
SPDX-FileCopyrightText: chan-mai
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkModalWindow
	ref="dialog"
	:width="480"
	:height="480"
	data-testid="mono-icon-dialog"
	@close="onClose"
	@esc="onClose"
	@click="onClose"
	@closed="emit('closed')"
>
	<template #header>{{ i18n.ts.avatar }}</template>
	<div :class="$style.content">
		<MkMonoIconPicker
			v-model="selectedColor"
			:applying="applying"
			@apply="apply"
		/>
	</div>
</MkModalWindow>
</template>

<script lang="ts" setup>
import { ref, useTemplateRef } from 'vue';
import * as Misskey from 'misskey-js';
import MkModalWindow from '@/components/MkModalWindow.vue';
import MkMonoIconPicker from '@/components/MkMonoIconPicker.vue';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import { misskeyApi, MisskeyApiError } from '@/utility/misskey-api.js';

const props = defineProps<{
	initialColor?: string | null;
}>();

const emit = defineEmits<{
	(ev: 'applied', account: Misskey.entities.MeDetailed): void;
	(ev: 'closed'): void;
	(ev: 'unforced'): void;
}>();

const dialog = useTemplateRef('dialog');
const selectedColor = ref<string | null>(props.initialColor ?? null);
const applying = ref(false);

function onClose(): void {
	if (applying.value) return;
	dialog.value?.close();
}

async function apply(): Promise<void> {
	if (applying.value) return;

	applying.value = true;
	try {
		const me = await misskeyApi('i/apply-mono-icon', {
			color: selectedColor.value ?? undefined,
			onlyIfUnset: false,
		});
		emit('applied', me);
		dialog.value?.close();
	} catch (err) {
		if (err instanceof MisskeyApiError && err.code === 'RESTRICTED_BY_ROLE') {
			const latest = await misskeyApi('i', {}).catch(() => null);
			if (latest != null && latest.policies.forceMonoIcon !== true) {
				emit('unforced');
				dialog.value?.close();
				return;
			}
		}

		await os.alert({
			type: 'error',
			text: i18n.ts._monoIcon.applyError,
		});
	} finally {
		applying.value = false;
	}
}
</script>

<style lang="scss" module>
.content {
	box-sizing: border-box;
	height: 100%;
	padding: 20px;
	overflow-y: auto;
}
</style>
