<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="_gaps_m">
	<MkInfo>{{ i18n.ts._instanceBlock.title }}</MkInfo>
	<MkTextarea v-model="instanceBlocks">
		<template #label>{{ i18n.ts._instanceBlock.heading }}</template>
		<template #caption>{{ i18n.ts._instanceBlock.instanceBlockDescription }}<br>{{ i18n.ts._instanceBlock.instanceBlockDescription2 }}</template>
	</MkTextarea>
	<MkButton primary :disabled="!changed" @click="save()"><i class="ti ti-device-floppy"></i> {{ i18n.ts.save }}</MkButton>
</div>
</template>

<script lang="ts" setup>
import { ref, watch } from 'vue';
import MkTextarea from '@/components/MkTextarea.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkButton from '@/components/MkButton.vue';
import { ensureSignin } from '@/i.js';
import { apiWithDialog } from '@/os.js';
import { updateCurrentAccount } from '@/accounts.js';
import { i18n } from '@/i18n.js';

const $i = ensureSignin();

const instanceBlocks = ref(($i.blockedInstances ?? []).join('\n'));
const changed = ref(false);
let applyingServerValue = false;

async function save() {
	const blocks = instanceBlocks.value
		.trim().split('\n')
		.map(el => el.trim())
		.filter(el => el);

	const updated = await apiWithDialog('i/update', {
		blockedInstances: blocks,
	}, undefined, {
		'76f19352-0faa-479b-a112-ef81fcc645b4': { text: i18n.ts._instanceBlock.invalidInstanceHost },
		'78957968-8b0a-42d0-be0a-869b6f52772c': { text: i18n.ts._instanceBlock.cannotBlockLocalInstance },
	}).catch(() => null);
	if (updated == null) return;

	const normalized = (updated.blockedInstances ?? []).join('\n');
	updateCurrentAccount({ blockedInstances: updated.blockedInstances ?? [] });
	if (instanceBlocks.value !== normalized) {
		applyingServerValue = true;
		instanceBlocks.value = normalized;
	}
	changed.value = false;
}

watch(instanceBlocks, () => {
	if (applyingServerValue) {
		applyingServerValue = false;
		return;
	}
	changed.value = true;
});
</script>
