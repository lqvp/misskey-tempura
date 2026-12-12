<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="_gaps">
	<MkLoading v-if="!llmHistoryLoaded"/>
	<div v-else-if="tasks.length === 0" class="_fullinfo">
		<MkResult type="empty" :text="emptyText"/>
	</div>
	<template v-else>
	<MkFolder v-for="task in tasks" :key="task.id">
		<template #icon>
			<i
				:class="['ti', statusIcon(task.status), $style.statusIcon, {
					[$style.statusQueued]: task.status === 'queued',
					[$style.statusRunning]: task.status === 'running',
					[$style.statusSucceeded]: task.status === 'succeeded',
					[$style.statusFailed]: task.status === 'failed',
					[$style.statusCanceled]: task.status === 'canceled',
					[$style.statusExpired]: task.status === 'expired',
					[$style.statusInterrupted]: task.status === 'interrupted',
				}]"
			></i>
		</template>
		<template #label>{{ llmPurposeLabel(task.purpose) }}</template>
		<template #caption>{{ llmTaskStatusLabel(task.status) }} · {{ modeLabel(task.mode) }}</template>
		<template #suffix><MkTime :time="task.updatedAt"/></template>
		<template v-if="hasActions(task)" #footer>
			<div class="_buttons">
				<MkButton v-if="task.mode === 'server' && task.serverJobId && !isTerminal(task.status)" danger @click="cancel(task.serverJobId)">
					<i class="ti ti-x"></i> {{ i18n.ts.cancel }}
				</MkButton>
				<MkButton v-if="isTerminal(task.status)" danger @click="remove(task.id)">
					<i class="ti ti-trash"></i> {{ i18n.ts.delete }}
				</MkButton>
			</div>
		</template>

		<div class="_gaps_s">
			<div v-if="task.model" :class="$style.metaLine">
				<i class="ti ti-cpu"></i>
				<span>{{ i18n.ts._llm.model }}: {{ task.model }}</span>
			</div>
			<div v-if="task.errorMessage" :class="$style.error" class="_selectable">
				<i class="ti ti-alert-triangle"></i>
				<span>{{ task.errorMessage }}</span>
			</div>
			<div v-if="task.result != null" class="_gaps_s">
				<div :class="$style.resultLabel">{{ i18n.ts._llm.result }}</div>
				<Mfm :text="resultText(task.result)" :isNote="false" :class="$style.resultText" class="_selectable"/>
			</div>
		</div>
	</MkFolder>
	</template>
</div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import MkButton from '@/components/MkButton.vue';
import MkFolder from '@/components/MkFolder.vue';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import { extractLLMText } from '@/utility/tempura-script/llm-response.js';
import { llmPurposeLabel, llmTaskStatusLabel } from '@/utility/tempura-script/llm/task-labels.js';
import type { LlmTaskHistoryEntry, LlmTaskStatus } from '@/utility/tempura-script/llm/task-center.js';
import {
	cancelServerLlmJob,
	deleteLlmTaskHistoryEntry,
	llmActiveTasks,
	llmHistory,
	llmHistoryLoaded,
} from '@/utility/tempura-script/llm/task-center.js';

const props = withDefaults(defineProps<{
	filter?: 'all' | 'active' | 'history';
}>(), {
	filter: 'all',
});

const tasks = computed(() => {
	const merged = new Map<string, LlmTaskHistoryEntry>();
	for (const task of llmHistory.value) merged.set(task.id, task);
	for (const task of llmActiveTasks.value) {
		merged.set(task.id, { ...merged.get(task.id), ...task });
	}
	return [...merged.values()]
		.filter(task => {
			if (props.filter === 'active') return !isTerminal(task.status);
			if (props.filter === 'history') return isTerminal(task.status);
			return true;
		})
		.sort((a, b) => b.updatedAt - a.updatedAt);
});

const emptyText = computed(() => props.filter === 'active' ? i18n.ts._llm.activeEmpty : i18n.ts._llm.historyEmpty);

function isTerminal(status: LlmTaskStatus): boolean {
	return ['succeeded', 'failed', 'canceled', 'expired', 'interrupted'].includes(status);
}

function statusIcon(status: LlmTaskStatus): string {
	switch (status) {
		case 'queued': return 'ti-clock';
		case 'running': return 'ti-brain';
		case 'succeeded': return 'ti-check';
		case 'failed': return 'ti-alert-triangle';
		case 'canceled': return 'ti-ban';
		case 'expired': return 'ti-clock-x';
		case 'interrupted': return 'ti-alert-triangle';
	}
}

function hasActions(task: LlmTaskHistoryEntry): boolean {
	return isTerminal(task.status) || (task.mode === 'server' && task.serverJobId != null);
}

function modeLabel(mode: 'server' | 'direct'): string {
	return mode === 'server' ? i18n.ts._llm.modeServer : i18n.ts._llm.modeDirect;
}

function resultText(result: unknown): string {
	try {
		return extractLLMText(result as Parameters<typeof extractLLMText>[0]);
	} catch {
		return JSON.stringify(result, null, 2);
	}
}

async function cancel(jobId: string): Promise<void> {
	try {
		await cancelServerLlmJob(jobId);
	} catch (error) {
		await os.alert({
			type: 'error',
			text: error instanceof Error ? error.message : i18n.ts.somethingHappened,
		});
	}
}

async function remove(id: string): Promise<void> {
	await deleteLlmTaskHistoryEntry(id);
}
</script>

<style lang="scss" module>
.statusIcon {
	font-size: 1.2em;
}

.statusQueued {
	color: var(--MI_THEME-warn);
}

.statusRunning {
	color: var(--MI_THEME-accent);
}

.statusSucceeded {
	color: var(--MI_THEME-success);
}

.statusFailed,
.statusInterrupted {
	color: var(--MI_THEME-error);
}

.statusCanceled {
	opacity: 0.7;
}

.statusExpired {
	color: var(--MI_THEME-warn);
}

.metaLine {
	display: flex;
	align-items: center;
	gap: 6px;
	font-size: 0.9em;
	opacity: 0.75;
}

.error {
	display: flex;
	align-items: flex-start;
	gap: 8px;
	padding: 10px 12px;
	border-radius: calc(var(--MI-radius) / 2);
	background: color-mix(in srgb, var(--MI_THEME-error) 10%, transparent);
	color: var(--MI_THEME-error);
	font-size: 0.9em;
	overflow-wrap: anywhere;
}

.error > i {
	margin-top: 0.15em;
	flex-shrink: 0;
}

.resultLabel {
	font-size: 0.85em;
	font-weight: bold;
	opacity: 0.7;
}

.resultText {
	display: block;
	padding: 12px;
	border-radius: calc(var(--MI-radius) / 2);
	background: var(--MI_THEME-bg);
	max-height: 320px;
	overflow: auto;
	white-space: pre-wrap;
	overflow-wrap: anywhere;
}
</style>
