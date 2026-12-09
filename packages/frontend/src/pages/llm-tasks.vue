<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader v-model:tab="tab" :actions="headerActions" :tabs="headerTabs" :swipable="true">
	<div class="_spacer" style="--MI_SPACER-w: 800px;">
		<MkLlmTaskCenter :filter="filter"/>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import type { PageHeaderItem } from '@/types/page-header.js';
import MkLlmTaskCenter from '@/components/MkLlmTaskCenter.vue';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import { clearLlmTaskHistory, llmHistory } from '@/utility/tempura-script/llm/task-center.js';

const tab = ref('all');
const filter = computed(() => tab.value as 'all' | 'active' | 'history');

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

const headerActions = computed<PageHeaderItem[]>(() => llmHistory.value.length > 0 ? [{
	text: i18n.ts._llm.clearHistory,
	icon: 'ti ti-trash',
	handler: clearAll,
}] : []);

const headerTabs = computed(() => [{
	key: 'all',
	title: i18n.ts.all,
	icon: 'ti ti-point',
}, {
	key: 'active',
	title: i18n.ts._llm.activeTasks,
	icon: 'ti ti-brain',
}, {
	key: 'history',
	title: i18n.ts._llm.history,
	icon: 'ti ti-history',
}]);

definePage(() => ({
	title: i18n.ts._llm.taskCenter,
	icon: 'ti ti-brain',
}));
</script>
