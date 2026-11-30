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
import { misskeyApi } from '@/utility/misskey-api.js';
import { updateCurrentAccount } from '@/accounts.js';
import { i18n } from '@/i18n.js';

const $i = ensureSignin();

const instanceBlocks = ref(($i.blockedInstances ?? []).join('\n'));
const changed = ref(false);

async function save() {
	const blocks = instanceBlocks.value
		.trim().split('\n')
		.map(el => el.trim())
		.filter(el => el);

	const updated = await misskeyApi('i/update', {
		blockedInstances: blocks,
	});

	updateCurrentAccount({ blockedInstances: updated.blockedInstances ?? [] });
	changed.value = false;
	instanceBlocks.value = (updated.blockedInstances ?? []).join('\n');
}

watch(instanceBlocks, () => {
	changed.value = true;
});
</script>
