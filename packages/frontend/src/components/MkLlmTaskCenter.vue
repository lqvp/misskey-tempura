<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="_gaps">
	<section v-if="activeTasks.length > 0" class="_panel" :class="$style.panel">
		<h2 :class="$style.sectionTitle">{{ i18n.ts._llm.activeTasks }}</h2>
		<div v-for="task in activeTasks" :key="task.id" :class="$style.task">
			<div :class="$style.taskMain">
				<div :class="$style.taskTitle">{{ llmPurposeLabel(task.purpose) }}</div>
				<div :class="$style.taskMeta">{{ llmTaskStatusLabel(task.status) }} · {{ modeLabel(task.mode) }}</div>
			</div>
			<button v-if="task.mode === 'server' && task.serverJobId" type="button" class="_button" :class="$style.smallButton" @click="cancel(task.serverJobId)">{{ i18n.ts.cancel }}</button>
		</div>
	</section>

	<section class="_panel" :class="$style.panel">
		<h2 :class="$style.sectionTitle">{{ i18n.ts._llm.history }}</h2>
		<div v-if="history.length === 0" :class="$style.empty">{{ i18n.ts._llm.historyEmpty }}</div>
		<div v-for="task in history" :key="task.id" :class="$style.task">
			<div :class="$style.taskMain">
				<div :class="$style.taskTitle">{{ llmPurposeLabel(task.purpose) }}</div>
				<div :class="$style.taskMeta">{{ llmTaskStatusLabel(task.status) }} · {{ modeLabel(task.mode) }} · {{ formatDate(task.updatedAt) }}</div>
				<div v-if="task.errorMessage" :class="$style.error">{{ task.errorMessage }}</div>
				<details v-if="task.result != null" :class="$style.result">
					<summary>{{ i18n.ts._llm.showResult }}</summary>
					<div :class="$style.resultText">{{ resultText(task.result) }}</div>
				</details>
			</div>
			<button type="button" class="_button" :class="$style.smallButton" :aria-label="i18n.ts.delete" @click="remove(task.id)"><i class="ti ti-trash"></i></button>
		</div>
	</section>
</div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { i18n } from '@/i18n.js';
import { dateTimeFormat } from '@/utility/intl-const.js';
import { extractLLMText } from '@/utility/tempura-script/llm-response.js';
import { llmPurposeLabel, llmTaskStatusLabel } from '@/utility/tempura-script/llm/task-labels.js';
import {
	cancelServerLlmJob,
	deleteLlmTaskHistoryEntry,
	llmActiveTasks,
	llmHistory,
} from '@/utility/tempura-script/llm/task-center.js';

const activeTasks = computed(() => llmActiveTasks.value);
const history = computed(() => llmHistory.value);

function modeLabel(mode: 'server' | 'direct'): string {
	return mode === 'server' ? i18n.ts._llm.modeServer : i18n.ts._llm.modeDirect;
}

function formatDate(value: number): string {
	return dateTimeFormat.format(new Date(value));
}

function resultText(result: unknown): string {
	try {
		return extractLLMText(result as Parameters<typeof extractLLMText>[0]);
	} catch {
		return JSON.stringify(result, null, 2);
	}
}

async function cancel(jobId: string): Promise<void> {
	await cancelServerLlmJob(jobId);
}

async function remove(id: string): Promise<void> {
	await deleteLlmTaskHistoryEntry(id);
}
</script>

<style lang="scss" module>
.panel {
	padding: 16px;
}

.sectionTitle {
	margin: 0;
	font-size: 0.9em;
	font-weight: bold;
	opacity: 0.8;
}

.task {
	display: flex;
	align-items: flex-start;
	gap: 8px;
	padding: 12px 0 0;
	margin-top: 12px;
	border-top: solid 1px var(--MI_THEME-divider);
}

.taskMain {
	flex: 1;
	min-width: 0;
}

.taskTitle {
	font-weight: bold;
}

.taskMeta,
.empty {
	font-size: 0.85em;
	opacity: 0.7;
}

.empty {
	margin-top: 12px;
}

.error {
	margin-top: 4px;
	font-size: 0.85em;
	color: var(--MI_THEME-error);
	overflow-wrap: anywhere;
}

.result {
	margin-top: 6px;
	font-size: 0.85em;
}

.resultText {
	margin-top: 6px;
	padding: 8px;
	border-radius: calc(var(--MI-radius) / 2);
	background: var(--MI_THEME-bg);
	white-space: pre-wrap;
	overflow-wrap: anywhere;
}

.smallButton {
	flex-shrink: 0;
	font-size: 0.85em;
}
</style>
