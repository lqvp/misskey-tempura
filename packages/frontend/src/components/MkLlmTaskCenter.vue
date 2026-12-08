<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="$style.root">
	<button class="_button" :class="[$style.launcher, { [$style.launcherActive]: activeTasks.length > 0 }]" :aria-label="i18n.ts._llm.taskCenter" @click="open = !open">
		<i class="ti ti-brain"></i>
		<span v-if="activeTasks.length > 0" :class="$style.badge">{{ activeTasks.length }}</span>
	</button>

	<div v-if="open" :class="$style.panel" class="_panel">
		<div :class="$style.header">
			<div :class="$style.title">{{ i18n.ts._llm.taskCenter }}</div>
			<button class="_button" :class="$style.iconButton" :aria-label="i18n.ts.close" @click="open = false"><i class="ti ti-x"></i></button>
		</div>

		<div v-if="activeTasks.length > 0" :class="$style.section">
			<div :class="$style.sectionTitle">{{ i18n.ts._llm.activeTasks }}</div>
			<div v-for="task in activeTasks" :key="task.id" :class="$style.task">
				<div :class="$style.taskMain">
					<div :class="$style.taskTitle">{{ llmPurposeLabel(task.purpose) }}</div>
					<div :class="$style.taskMeta">{{ llmTaskStatusLabel(task.status) }} · {{ modeLabel(task.mode) }}</div>
				</div>
				<button v-if="task.mode === 'server' && task.serverJobId" class="_button" :class="$style.smallButton" @click="cancel(task.serverJobId)">{{ i18n.ts.cancel }}</button>
			</div>
		</div>

		<div :class="$style.section">
			<div :class="$style.historyHeader">
				<div :class="$style.sectionTitle">{{ i18n.ts._llm.history }}</div>
				<button v-if="history.length > 0" class="_button" :class="$style.smallButton" @click="clearAll">{{ i18n.ts._llm.clearHistory }}</button>
			</div>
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
				<button class="_button" :class="$style.smallButton" :aria-label="i18n.ts.delete" @click="remove(task.id)"><i class="ti ti-trash"></i></button>
			</div>
		</div>
	</div>
</div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import { useRouter } from '@/router.js';
import { dateTimeFormat } from '@/utility/intl-const.js';
import { extractLLMText } from '@/utility/tempura-script/llm-response.js';
import { llmPurposeLabel, llmTaskStatusLabel } from '@/utility/tempura-script/llm/task-labels.js';
import {
	cancelServerLlmJob,
	clearLlmTaskHistory,
	deleteLlmTaskHistoryEntry,
	markStaleDirectLlmTasksInterrupted,
	llmActiveTasks,
	llmHistory,
	loadLlmTaskHistory,
	syncServerLlmJobs,
} from '@/utility/tempura-script/llm/task-center.js';

const zIndex = os.claimZIndex('low');
const router = useRouter();
const open = ref(false);
const activeTasks = computed(() => llmActiveTasks.value);
const history = computed(() => llmHistory.value);

function openFromEvent(): void {
	open.value = true;
}

watch(() => router.currentRef.value.props.get('llmTaskCenter'), value => {
	if (value === '1') open.value = true;
}, { immediate: true });

function syncWhenVisible(): void {
	if (window.document.hidden) return;
	void syncServerLlmJobs();
	void markStaleDirectLlmTasksInterrupted();
}

let maintenanceInterval: number | undefined;

onMounted(() => {
	void loadLlmTaskHistory().then(() => syncWhenVisible());
	maintenanceInterval = window.setInterval(() => {
		if (history.value.some(task => task.mode === 'direct' && task.status === 'running')) {
			void markStaleDirectLlmTasksInterrupted();
		}
		if (activeTasks.value.some(task => task.mode === 'server')) void syncServerLlmJobs();
	}, 3000);
	window.document.addEventListener('visibilitychange', syncWhenVisible);
	window.addEventListener('tempura-open-llm-task-center', openFromEvent);
});

onUnmounted(() => {
	if (maintenanceInterval != null) window.clearInterval(maintenanceInterval);
	window.document.removeEventListener('visibilitychange', syncWhenVisible);
	window.removeEventListener('tempura-open-llm-task-center', openFromEvent);
});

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

async function clearAll(): Promise<void> {
	const confirm = await os.confirm({
		type: 'warning',
		title: i18n.ts._llm.clearHistory,
		text: i18n.ts._llm.clearHistoryConfirm,
		okText: i18n.ts.delete,
		cancelText: i18n.ts.cancel,
	});
	if (confirm.canceled) return;
	await clearLlmTaskHistory();
}
</script>

<style lang="scss" module>
.root {
	position: fixed;
	right: var(--MI-margin);
	bottom: calc(var(--MI-minBottomSpacing) + var(--MI-margin));
	z-index: v-bind(zIndex);
}

.launcher {
	position: relative;
	display: flex;
	align-items: center;
	justify-content: center;
	width: 44px;
	height: 44px;
	border-radius: 999px;
	background: var(--MI_THEME-panel);
	color: var(--MI_THEME-fg);
	border: solid 1px var(--MI_THEME-divider);
}

.launcherActive {
	color: var(--MI_THEME-accent);
}

.badge {
	position: absolute;
	top: -4px;
	right: -4px;
	min-width: 18px;
	height: 18px;
	padding: 0 5px;
	border-radius: 999px;
	background: var(--MI_THEME-accent);
	color: var(--MI_THEME-fgOnAccent);
	font-size: 0.75em;
	line-height: 18px;
	text-align: center;
}

.panel {
	position: absolute;
	right: 0;
	bottom: 54px;
	width: min(420px, calc(100vw - 32px));
	max-height: min(620px, calc(100vh - 100px));
	overflow-y: auto;
	border-radius: var(--MI-radius);
	padding: 12px;
}

.header,
.historyHeader,
.task {
	display: flex;
	align-items: center;
	gap: 8px;
}

.header,
.historyHeader {
	justify-content: space-between;
}

.title {
	font-weight: bold;
}

.section {
	margin-top: 12px;
}

.sectionTitle {
	font-size: 0.9em;
	font-weight: bold;
	opacity: 0.8;
}

.task {
	align-items: flex-start;
	padding: 10px 0;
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

.smallButton,
.iconButton {
	flex-shrink: 0;
}

.smallButton {
	font-size: 0.85em;
}
</style>
