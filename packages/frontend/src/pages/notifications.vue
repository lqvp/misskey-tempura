<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader v-model:tab="tab" :actions="headerActions" :tabs="headerTabs" :swipable="true">
	<div class="_spacer" style="--MI_SPACER-w: 800px;">
		<div v-if="tab === 'all'">
			<MkStreamingNotificationsTimeline :class="$style.notifications" :excludeTypes="excludeTypes"/>
		</div>
		<div v-else-if="tab === 'newNote'" key="newNote">
			<MkStreamingNotificationsTimeline :class="$style.notifications" :excludeTypes="newNoteExcludeTypes" :notUseGrouped="true"/>
		</div>
		<div v-else-if="tab === 'mentions'">
			<MkNotesTimeline :paginator="mentionsPaginator"/>
		</div>
		<div v-else-if="tab === 'directNotes'">
			<MkNotesTimeline :paginator="directNotesPaginator"/>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, markRaw, ref } from 'vue';
import { notificationTypes } from 'misskey-js';
import type { PageHeaderItem } from '@/types/page-header.js';
import MkStreamingNotificationsTimeline from '@/components/MkStreamingNotificationsTimeline.vue';
import MkNotesTimeline from '@/components/MkNotesTimeline.vue';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import { Paginator } from '@/utility/paginator.js';
import { generateNotificationDigest } from '@tempura/frontend/utility/tempura-script/notification-digest.js';
import { displayLlmError } from '@tempura/frontend/utils/errorHandler.js';
import { prefer } from '@/preferences.js';
import { $i } from '@/i.js';

const tab = ref('all');
const includeTypes = ref<string[] | null>(null);
const excludeTypes = computed(() => includeTypes.value ? notificationTypes.filter(t => !includeTypes.value!.includes(t)) : undefined);
const newNoteExcludeTypes = computed(() => notificationTypes.filter(t => !['note'].includes(t)));

const mentionsPaginator = markRaw(new Paginator('notes/mentions', {
	limit: 10,
}));

const directNotesPaginator = markRaw(new Paginator('notes/mentions', {
	limit: 10,
	params: {
		visibility: 'specified',
	},
}));

function setFilter(ev: PointerEvent) {
	const typeItems = notificationTypes.map(t => ({
		text: i18n.ts._notification._types[t],
		active: (includeTypes.value && includeTypes.value.includes(t)) ?? false,
		action: () => {
			includeTypes.value = [t];
		},
	}));
	const items = includeTypes.value != null ? [{
		icon: 'ti ti-x',
		text: i18n.ts.clear,
		action: () => {
			includeTypes.value = null;
		},
	}, { type: 'divider' as const }, ...typeItems] : typeItems;
	os.popupMenu(items, ev.currentTarget ?? ev.target);
}

async function openNotificationDigest() {
	const waitingState: { done?: ReturnType<typeof os.waiting> } = {};
	let digest: Awaited<ReturnType<typeof generateNotificationDigest>>;
	try {
		digest = await generateNotificationDigest({
			beforeSend: (_destination, sending) => {
				if (sending) waitingState.done ??= os.waiting();
			},
		});
	} catch (error) {
		waitingState.done?.();
		displayLlmError(error as Error, i18n.ts._llm._error.notificationDigest);
		return;
	}

	waitingState.done?.({ success: true });
	// 読込失敗は popupAsyncWithDialog が通知するため、ここでは重複表示しない
	const { dispose } = await os.popupAsyncWithDialog(import('@tempura/frontend/components/MkNotificationDigestDialog.vue').then(x => x.default), {
		digest,
	}, {
		closed: () => dispose(),
	}).catch(() => ({ dispose: () => {} }));
}

const headerActions = computed<PageHeaderItem[]>(() => ([tab.value === 'all' ? {
	text: i18n.ts.filter,
	icon: 'ti ti-filter',
	highlighted: includeTypes.value != null,
	handler: setFilter,
} : undefined, tab.value === 'all' && ($i?.policies.canUseGeminiLLMAPI || prefer.s.openaiToken) ? {
	text: i18n.ts._llm.notificationDigest,
	icon: 'ti ti-sparkles',
	handler: openNotificationDigest,
} : undefined, tab.value === 'all' ? {
	text: i18n.ts.markAllAsRead,
	icon: 'ti ti-check',
	handler: () => {
		os.apiWithDialog('notifications/mark-all-as-read', {});
	},
} : undefined] as (PageHeaderItem | undefined)[]).filter(x => x !== undefined));

const headerTabs = computed(() => [{
	key: 'all',
	title: i18n.ts.all,
	icon: 'ti ti-point',
}, {
	key: 'newNote',
	title: i18n.ts.newNotes,
	icon: 'ti ti-pencil',
}, {
	key: 'mentions',
	title: i18n.ts.mentions,
	icon: 'ti ti-at',
}, {
	key: 'directNotes',
	title: i18n.ts.directNotes,
	icon: 'ti ti-mail',
}]);

definePage(() => ({
	title: i18n.ts.notifications,
	icon: 'ti ti-bell',
}));
</script>

<style module lang="scss">
.notifications {
	border-radius: var(--MI-radius);
	overflow: clip;
}
</style>
