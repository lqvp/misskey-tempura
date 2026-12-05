<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="$style.root">
	<MkChartLegend ref="legendEl"/>
	<div :class="$style.chart">
		<canvas ref="canvasEl"></canvas>
	</div>
</div>
</template>

<script lang="ts" setup>
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue';
import { Chart } from 'chart.js';
import MkChartLegend from '@/components/MkChartLegend.vue';
import { initChart } from '@/utility/init-chart.js';
import { chartLegend } from '@/utility/chart-legend.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	daily: {
		date: string;
		counters: {
			successes: string;
			failures: string;
		};
	}[];
}>();

const canvasEl = useTemplateRef('canvasEl');
const legendEl = useTemplateRef('legendEl');
let chart: Chart | null = null;

function chartData() {
	return {
		labels: props.daily.map(day => day.date),
		datasets: [{
			label: i18n.ts._llmUsage.successes,
			data: props.daily.map(day => Number(day.counters.successes)),
			backgroundColor: '#41b883',
			stack: 'requests',
		}, {
			label: i18n.ts._llmUsage.failures,
			data: props.daily.map(day => Number(day.counters.failures)),
			backgroundColor: '#ec4137',
			stack: 'requests',
		}],
	};
}

function render() {
	if (canvasEl.value == null) return;
	chart?.destroy();
	chart = new Chart(canvasEl.value, {
		type: 'bar',
		data: chartData(),
		options: {
			maintainAspectRatio: false,
			scales: {
				x: { stacked: true },
				y: { stacked: true, beginAtZero: true },
			},
			plugins: {
				legend: { display: false },
			},
		},
		plugins: [chartLegend(legendEl.value)],
	});
}

watch(() => props.daily, render, { deep: true });

onMounted(() => {
	initChart();
	render();
});

onBeforeUnmount(() => {
	chart?.destroy();
});
</script>

<style module lang="scss">
.root {
	padding: 16px;
}

.chart {
	height: 240px;
}
</style>
