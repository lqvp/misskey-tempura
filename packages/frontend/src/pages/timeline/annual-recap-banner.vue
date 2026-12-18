<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div v-if="available && !dismissed" :class="$style.root">
	<i class="ti ti-gift" :class="$style.icon"></i>
	<div :class="$style.body">
		<div :class="$style.title">{{ i18n.ts._annualRecap.bannerTitle }}</div>
		<div :class="$style.description">{{ i18n.ts._annualRecap.bannerDescription }}</div>
	</div>
	<MkA :class="$style.open" to="/settings/annual-recap">{{ i18n.ts._annualRecap.bannerOpen }}</MkA>
	<button class="_button" :class="$style.close" :aria-label="i18n.ts.close" @click="dismiss">
		<i class="ti ti-x"></i>
	</button>
</div>
</template>

<script lang="ts" setup>
import { onMounted, ref } from 'vue';
import { i18n } from '@/i18n.js';
import { miLocalStorage } from '@/local-storage.js';
import { misskeyApi } from '@/utility/misskey-api.js';

const props = defineProps<{
	accountId: string;
}>();

const available = ref(false);
const year = new Date().getUTCFullYear();
const storageKey = `annualRecapHidden:${props.accountId}:${year}` as const;
const dismissed = ref(miLocalStorage.getItem(storageKey) === 'true');

function isSharingPeriod(date: Date): boolean {
	return date.getUTCMonth() === 11 && date.getUTCDate() >= 10;
}

function dismiss() {
	dismissed.value = true;
	miLocalStorage.setItem(storageKey, 'true');
}

onMounted(async () => {
	if (dismissed.value || !isSharingPeriod(new Date())) return;
	try {
		const res = await misskeyApi('i/annual-recap', { statusOnly: true });
		available.value = res.available;
	} catch {
		available.value = false;
	}
});
</script>

<style lang="scss" module>
.root {
	display: flex;
	align-items: center;
	gap: 12px;
	margin-bottom: var(--MI-margin);
	padding: 14px 16px;
	background: linear-gradient(120deg, var(--MI_THEME-accentedBg), color-mix(in srgb, var(--MI_THEME-accent) 18%, var(--MI_THEME-panel)));
	border: solid 1px var(--MI_THEME-divider);
	border-radius: var(--MI-radius);
}

.icon {
	color: var(--MI_THEME-accent);
	font-size: 180%;
}

.body {
	min-width: 0;
	flex: 1;
}

.title {
	font-weight: bold;
}

.description {
	margin-top: 2px;
	color: color-mix(in srgb, var(--MI_THEME-fg) 70%, transparent);
	font-size: 86%;
}

.open {
	flex-shrink: 0;
	padding: 7px 13px;
	color: var(--MI_THEME-fgOnAccent);
	font-weight: bold;
	background: var(--MI_THEME-accent);
	border-radius: var(--MI-radius);
	text-decoration: none;
}

.close {
	flex-shrink: 0;
	padding: 5px;
	color: color-mix(in srgb, var(--MI_THEME-fg) 70%, transparent);
}
</style>
