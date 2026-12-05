<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkContainer :showHeader="widgetProps.showHeader" class="mkw-earthQuake">
	<template #icon><i class="ti ti-globe"></i></template>
	<template #header>{{ i18n.ts._widgets.earthQuake }}</template>
	<template #func="{ buttonStyleClass }">
		<button class="_button" :class="buttonStyleClass" @click="fetchEarthquakeData()"><i class="ti ti-refresh"></i></button>
		<button class="_button" :class="buttonStyleClass" @click="configure()"><i class="ti ti-settings"></i></button>
	</template>

	<div :class="$style.root">
		<MkLoading v-if="fetching"/>
		<div v-else>
			<div v-if="quakes.length">
				<div :class="$style.earthquakeList">
					<div v-for="quake in quakes" :key="quake.EventID" :class="$style.quakeItem">
						<div :class="$style.intensityNumber" :style="{backgroundColor: getShindoColor(quake.shindo).bg, color: getShindoColor(quake.shindo).fg}">
							{{ quake.shindo }}
						</div>
						<div :class="$style.quakeDetails">
							<div :class="$style.location">{{ quake.location }}</div>
							<div :class="$style.datetime">{{ formatDateTime(quake.time_full || quake.time) }}</div>
						</div>
						<div :class="$style.rightInfo">
							<div :class="$style.magnitude">{{ formatMagnitude(quake.magnitude) }}</div>
							<div :class="$style.depth">{{ i18n.ts._widgets._eq.depth }}: {{ quake.depth }}</div>
						</div>
					</div>
				</div>
			</div>
			<div v-else>
				<div :class="$style.noData">{{ i18n.ts.nothing }}</div>
			</div>
		</div>
	</div>
</MkContainer>
</template>

<script lang="ts" setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { useWidgetPropsManager } from '@/widgets/widget.js';
import type { WidgetComponentEmits, WidgetComponentExpose, WidgetComponentProps } from '@/widgets/widget.js';
import MkContainer from '@/components/MkContainer.vue';
import MkLoading from '@/components/global/MkLoading.vue';
import { i18n } from '@/i18n.js';
import { formatJSTDateTimeMinutes } from '@tempura/frontend/utility/tempura-script/earthquake/datetime.js';
import { getShindoColor } from '@tempura/frontend/utility/tempura-script/earthquake/intensity.js';
import { extractEarthquakeListEntries } from '@tempura/frontend/utility/tempura-script/earthquake/validation.js';
import type { EarthquakeListEntry } from '@tempura/frontend/utility/tempura-script/earthquake/types.js';

// Define the widget props type
type WidgetProps = {
	showHeader: boolean;
	apiUrl: string;
	refreshIntervalSec: number;
	historyCount: number;
};

const name = 'earthQuake';

const widgetPropsDef = {
	showHeader: {
		type: 'boolean' as const,
		default: true,
	},
	apiUrl: {
		type: 'string' as const,
		default: 'https://api.wolfx.jp/jma_eqlist.json',
	},
	refreshIntervalSec: {
		type: 'number' as const,
		default: 60,
	},
	historyCount: {
		type: 'number' as const,
		default: 4,
	},
};

const props = defineProps<WidgetComponentProps<WidgetProps>>();
const emit = defineEmits<WidgetComponentEmits<WidgetProps>>();

const { widgetProps, configure } = useWidgetPropsManager(name, widgetPropsDef, props, emit);

const entries = ref<EarthquakeListEntry[]>([]);
const fetching = ref(true);
const md5 = ref('');
let fetchInFlight = false;
let intervalId: number | null = null;

const quakes = computed(() => entries.value.slice(0, Math.max(0, widgetProps.historyCount)));

function formatDateTime(time: string): string {
	return formatJSTDateTimeMinutes(time);
}

function formatMagnitude(magnitudeValue: string | number): string {
	if (magnitudeValue && /^\d+(\.\d+)?$/.test(String(magnitudeValue))) {
		return 'M ' + magnitudeValue;
	}
	return '-';
}

async function fetchEarthquakeData(): Promise<void> {
	if (fetchInFlight) return;
	fetchInFlight = true;
	fetching.value = true;

	const abortController = new AbortController();
	const timeoutId = window.setTimeout(() => abortController.abort(), 15_000);

	try {
		const url = new URL(widgetProps.apiUrl, window.location.href);
		url.searchParams.set('_', String(Date.now()));
		const response = await window.fetch(url, { cache: 'no-store', signal: abortController.signal });
		if (!response.ok) {
			throw new Error(`Failed to fetch earthquake list: ${response.status}`);
		}

		const payload: unknown = await response.json();
		const nextEntries = extractEarthquakeListEntries(payload);
		if (nextEntries.length === 0) {
			throw new Error('Earthquake list payload did not contain valid entries');
		}

		const nextMd5 = typeof payload === 'object' && payload != null && 'md5' in payload && typeof payload.md5 === 'string'
			? payload.md5
			: '';
		if (nextMd5 && nextMd5 === md5.value) return;

		entries.value = nextEntries;
		md5.value = nextMd5;
	} catch (error) {
		console.error('Failed to fetch earthquake data:', error);
	} finally {
		window.clearTimeout(timeoutId);
		fetchInFlight = false;
		fetching.value = false;
	}
}

function stopPolling(): void {
	if (intervalId != null) {
		window.clearInterval(intervalId);
		intervalId = null;
	}
}

function startPolling(): void {
	stopPolling();
	if (widgetProps.refreshIntervalSec > 0) {
		intervalId = window.setInterval(fetchEarthquakeData, widgetProps.refreshIntervalSec * 1000);
	}
}

watch(() => widgetProps.refreshIntervalSec, startPolling);

onMounted(() => {
	fetchEarthquakeData();
	startPolling();
});

onUnmounted(stopPolling);

// Define component expose
const widgetId = computed(() => props.widget ? props.widget.id : null);

defineExpose<WidgetComponentExpose>({
	name,
	configure,
	id: widgetId.value,
});
</script>

<style lang="scss" module>
.root {
  padding: 0;
  font-family: sans-serif;
}

.noData {
  text-align: center;
  padding: 16px;
  color: var(--MI_THEME-fg);
}

.earthquakeList {
  display: flex;
  flex-direction: column;
}

.quakeItem {
  display: flex;
  align-items: center;
  padding: 8px 10px;
  border-bottom: 1px solid var(--MI_THEME-divider);
}

.intensityNumber {
  width: 38px;
  height: 38px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 1.2rem;
  font-weight: bold;
  border-radius: 0;
  margin-right: 8px;
	text-align: center;
}

.quakeDetails {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.location {
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  margin-bottom: 2px;
  font-size: 0.9rem;
}

.datetime {
  font-size: 0.8rem;
  color: var(--MI_THEME-fg);
  margin-bottom: 2px;
}

.rightInfo {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  margin-left: auto;
  text-align: right;
  min-width: 80px;
}

.magnitude {
  font-size: 0.9rem;
  font-weight: 600;
  margin-bottom: 4px;
}

.depth {
  font-size: 0.8rem;
  color: var(--MI_THEME-fg);
}

.intensityBox {
  width: 40px;
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 1.5rem;
  font-weight: bold;
  margin-left: 10px;
  border-radius: 0;

  :global(.shindominusfirst),
  :global(.shindominus) {
    font-size: 0.75rem;
    position: relative;
    top: 5px;
    right: 1px;
  }

  :global(.shindoplusfirst),
  :global(.shindoplus) {
    font-size: 0.75rem;
    position: relative;
    top: 5px;
    right: 1px;
  }
}
</style>

<style scoped>
.mkw-earthQuake {
  font-family: 'Arial', sans-serif;
  padding: 0;
}
</style>
