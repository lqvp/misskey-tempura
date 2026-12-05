<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="$style.root">
	<MkKeyValue v-for="item in items" :key="item.key">
		<template #key>{{ item.label }}</template>
		<template #value>{{ item.value }}</template>
	</MkKeyValue>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import type { Endpoints } from 'misskey-js';
import MkKeyValue from '@/components/MkKeyValue.vue';
import { i18n } from '@/i18n.js';
import { formatUsageCount } from '@tempura/frontend/utility/llm-usage.js';

type Counters = Endpoints['admin/llm-usage/overview']['res']['summary'];

const props = defineProps<{
	counters: Counters;
	compact?: boolean;
}>();

const items = computed(() => {
	const all = [
		{ key: 'requests', label: i18n.ts._llmUsage.requests, value: formatUsageCount(props.counters.requests) },
		{ key: 'successes', label: i18n.ts._llmUsage.successes, value: formatUsageCount(props.counters.successes) },
		{ key: 'failures', label: i18n.ts._llmUsage.failures, value: formatUsageCount(props.counters.failures) },
		{ key: 'input', label: i18n.ts._llmUsage.inputTokens, value: formatUsageCount(props.counters.tokens.input.value) },
		{ key: 'output', label: i18n.ts._llmUsage.outputTokens, value: formatUsageCount(props.counters.tokens.output.value) },
		{ key: 'thinking', label: i18n.ts._llmUsage.thinkingTokens, value: formatUsageCount(props.counters.tokens.thinking.value) },
		{ key: 'cached', label: i18n.ts._llmUsage.cachedTokens, value: formatUsageCount(props.counters.tokens.cached.value) },
		{ key: 'total', label: i18n.ts._llmUsage.totalTokens, value: formatUsageCount(props.counters.tokens.total.value) },
	];
	return props.compact ? all.filter(item => ['requests', 'input', 'output', 'total'].includes(item.key)) : all;
});
</script>

<style module lang="scss">
.root {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
	gap: 8px 16px;
}
</style>
