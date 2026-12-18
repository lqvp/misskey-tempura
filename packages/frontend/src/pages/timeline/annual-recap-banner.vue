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
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { i18n } from '@/i18n.js';
import { miLocalStorage } from '@/local-storage.js';
import { misskeyApi } from '@/utility/misskey-api.js';

const props = defineProps<{
	accountId: string;
}>();

type StatusCache = {
	available: boolean;
	asOf: string;
	validUntil: number;
};

const statusCacheKey = `annualRecapStatus:${props.accountId}` as const;

function hiddenStorageKeyFor(date: Date) {
	return `annualRecapHidden:${props.accountId}:${date.getUTCFullYear()}` as const;
}

function nextBoundary(date: Date): number {
	const year = date.getUTCFullYear();
	const start = Date.UTC(year, 11, 10);
	return date.getTime() < start ? start : Date.UTC(year + 1, 0, 1);
}

function readStatusCache(): StatusCache | null {
	try {
		const cache = miLocalStorage.getItemAsJson(statusCacheKey) as Partial<StatusCache> | undefined;
		if (cache == null || typeof cache.available !== 'boolean' || typeof cache.asOf !== 'string' || typeof cache.validUntil !== 'number') return null;
		if (!Number.isFinite(Date.parse(cache.asOf)) || !Number.isFinite(cache.validUntil)) return null;
		return cache as StatusCache;
	} catch {
		return null;
	}
}

function writeStatusCache(cache: StatusCache) {
	miLocalStorage.setItemAsJson(statusCacheKey, cache);
}

const available = ref(false);
let hiddenStorageKey = hiddenStorageKeyFor(new Date());
const dismissed = ref(false);
let timer: number | null = null;
let fetching = false;
let disposed = false;

function schedule(delay: number) {
	if (disposed) return;
	if (timer != null) window.clearTimeout(timer);
	timer = window.setTimeout(refresh, Math.min(86400000, Math.max(1, delay)));
}

function refresh() {
	if (disposed) return;
	const now = Date.now();
	let cache = readStatusCache();
	if (cache == null) {
		available.value = false;
		miLocalStorage.removeItem(statusCacheKey);
		void fetchStatus();
		return;
	}

	let advanced = false;
	while (now >= cache.validUntil) {
		const boundary: Date = new Date(cache.validUntil);
		cache = {
			available: !cache.available,
			asOf: boundary.toISOString(),
			validUntil: nextBoundary(boundary),
		};
		advanced = true;
	}
	if (advanced) writeStatusCache(cache);

	available.value = cache.available;
	hiddenStorageKey = hiddenStorageKeyFor(new Date(cache.asOf));
	dismissed.value = miLocalStorage.getItem(hiddenStorageKey) === 'true';
	schedule(cache.validUntil - now);
}

async function fetchStatus() {
	if (fetching) return;
	fetching = true;
	try {
		const res = await misskeyApi('i/annual-recap', { statusOnly: true });
		const asOf = new Date(res.asOf);
		writeStatusCache({
			available: res.available,
			asOf: res.asOf,
			validUntil: nextBoundary(asOf),
		});
		if (!disposed) refresh();
	} catch {
		if (disposed) return;
		available.value = false;
		schedule(3600000);
	} finally {
		fetching = false;
	}
}

function dismiss() {
	dismissed.value = true;
	miLocalStorage.setItem(hiddenStorageKey, 'true');
}

onMounted(() => {
	refresh();
});

onBeforeUnmount(() => {
	disposed = true;
	if (timer != null) window.clearTimeout(timer);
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
