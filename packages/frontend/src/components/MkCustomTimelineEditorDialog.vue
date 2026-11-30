<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkModalWindow
	ref="dialog"
	:width="500"
	:height="600"
	:withOkButton="false"
	@close="dialog?.close()"
	@closed="emit('closed')"
>
	<template #header><i class="ti ti-adjustments"></i> {{ timeline == null ? i18n.ts._customTimeline.add : i18n.ts._customTimeline.edit }}</template>

	<div class="_spacer" style="--MI_SPACER-w: 450px;">
		<div class="_gaps">
			<MkInput v-model="name">
				<template #label>{{ i18n.ts.name }}</template>
			</MkInput>

			<MkFolder :defaultOpen="true">
				<template #icon><i class="ti ti-timeline"></i></template>
				<template #label>{{ i18n.ts._customTimeline.sources }}</template>

				<div class="_gaps">
					<div :class="$style.switchGrid">
						<MkSwitch v-model="useHome">{{ i18n.ts._timelines.home }}</MkSwitch>
						<MkSwitch v-model="useLocal">{{ i18n.ts._timelines.local }}</MkSwitch>
						<MkSwitch v-model="useSocial">{{ i18n.ts._timelines.social }}</MkSwitch>
						<MkSwitch v-model="useGlobal">{{ i18n.ts._timelines.global }}</MkSwitch>
					</div>
				</div>
			</MkFolder>

			<MkFolder v-if="lists.length > 0">
				<template #icon><i class="ti ti-list"></i></template>
				<template #label>{{ i18n.ts.lists }}</template>

				<div class="_gaps">
					<MkSwitch v-for="list in lists" :key="list.id" :modelValue="listIds.includes(list.id)" @update:modelValue="toggleListId(list.id, $event)">{{ list.name }}</MkSwitch>
				</div>
			</MkFolder>

			<MkFolder v-if="relays.length > 0">
				<template #icon><i class="ti ti-planet"></i></template>
				<template #label>{{ i18n.ts.relays }}</template>

				<div class="_gaps">
					<MkSwitch v-for="relay in relays" :key="relay.id" :modelValue="relayIds.includes(relay.id)" @update:modelValue="toggleRelayId(relay.id, $event)">{{ relay.inbox }}</MkSwitch>
				</div>
			</MkFolder>

			<MkFolder :defaultOpen="true">
				<template #icon><i class="ti ti-filter"></i></template>
				<template #label>{{ i18n.ts.filter }}</template>

				<div class="_gaps">
					<MkTextarea v-model="includeKeywordsText">
						<template #label>{{ i18n.ts._customTimeline.includeKeywords }}</template>
						<template #caption>{{ i18n.ts._customTimeline.keywordsCaption }}</template>
					</MkTextarea>
					<MkTextarea v-model="excludeKeywordsText">
						<template #label>{{ i18n.ts._customTimeline.excludeKeywords }}</template>
						<template #caption>{{ i18n.ts._customTimeline.keywordsCaption }}</template>
					</MkTextarea>
				</div>
			</MkFolder>

			<MkFolder :defaultOpen="true">
				<template #icon><i class="ti ti-eye"></i></template>
				<template #label>{{ i18n.ts.displayOfNote }}</template>

				<div class="_gaps">
					<MkSwitch v-model="withRenotes">{{ i18n.ts.showRenotes }}</MkSwitch>
					<MkSwitch v-model="withReplies">{{ i18n.ts.withReplies }}</MkSwitch>
					<MkSwitch v-model="onlyFiles">{{ i18n.ts.fileAttachedOnly }}</MkSwitch>
				</div>
			</MkFolder>
		</div>
	</div>

	<template #footer>
		<div :class="$style.footer">
			<template v-if="timeline != null">
				<template v-if="confirmingDelete">
					<span :class="$style.deleteConfirm">{{ i18n.ts.deleteConfirm }}</span>
					<MkButton small rounded danger @click="remove"><i class="ti ti-trash"></i> {{ i18n.ts.delete }}</MkButton>
					<MkButton small rounded @click="confirmingDelete = false">{{ i18n.ts.cancel }}</MkButton>
				</template>
				<MkButton v-else small transparent rounded danger @click="confirmingDelete = true"><i class="ti ti-trash"></i> {{ i18n.ts.delete }}</MkButton>
			</template>
			<MkButton primary rounded :disabled="!canSave" @click="save"><i class="ti ti-device-floppy"></i> {{ i18n.ts.save }}</MkButton>
		</div>
	</template>
</MkModalWindow>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref, useTemplateRef } from 'vue';
import MkModalWindow from '@/components/MkModalWindow.vue';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import MkTextarea from '@/components/MkTextarea.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import MkFolder from '@/components/MkFolder.vue';
import type { CustomTimeline } from '@/timelines.js';
import { customTimelineHasSource } from '@/timelines.js';
import { i18n } from '@/i18n.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { genId } from '@/utility/id.js';

const props = defineProps<{
	timeline?: CustomTimeline;
}>();

const emit = defineEmits<{
	(ev: 'saved', value: CustomTimeline): void;
	(ev: 'deleted', value: CustomTimeline): void;
	(ev: 'closed'): void;
}>();

const dialog = useTemplateRef('dialog');
const name = ref(props.timeline?.name ?? '');
const useHome = ref(props.timeline?.useHome ?? true);
const useLocal = ref(props.timeline?.useLocal ?? false);
const useSocial = ref(props.timeline?.useSocial ?? false);
const useGlobal = ref(props.timeline?.useGlobal ?? false);
const listIds = ref([...(props.timeline?.listIds ?? [])]);
const relayIds = ref([...(props.timeline?.relayIds ?? [])]);
const includeKeywordsText = ref((props.timeline?.includeKeywords ?? []).join('\n'));
const excludeKeywordsText = ref((props.timeline?.excludeKeywords ?? []).join('\n'));
const withRenotes = ref(props.timeline?.withRenotes ?? true);
const withReplies = ref(props.timeline?.withReplies ?? false);
const onlyFiles = ref(props.timeline?.onlyFiles ?? false);
const confirmingDelete = ref(false);
const lists = ref<{ id: string; name: string }[]>([]);
const relays = ref<{ id: string; inbox: string }[]>([]);

const canSave = computed(() => name.value.trim() !== '' && customTimelineHasSource(draft()));

function lines(value: string): string[] {
	return value.split('\n').map(x => x.trim()).filter(x => x !== '');
}

function draft(): CustomTimeline {
	return {
		id: props.timeline?.id ?? genId(),
		name: name.value.trim(),
		useHome: useHome.value,
		useLocal: useLocal.value,
		useSocial: useSocial.value,
		useGlobal: useGlobal.value,
		listIds: [...listIds.value],
		relayIds: [...relayIds.value],
		includeKeywords: lines(includeKeywordsText.value),
		excludeKeywords: lines(excludeKeywordsText.value),
		withRenotes: withRenotes.value,
		withReplies: withReplies.value,
		onlyFiles: onlyFiles.value,
	};
}

function toggleListId(id: string, enabled: boolean) {
	listIds.value = enabled ? [...new Set([...listIds.value, id])] : listIds.value.filter(x => x !== id);
}

function toggleRelayId(id: string, enabled: boolean) {
	relayIds.value = enabled ? [...new Set([...relayIds.value, id])] : relayIds.value.filter(x => x !== id);
}

function save() {
	emit('saved', draft());
	dialog.value?.close();
}

function remove() {
	if (props.timeline == null) return;
	emit('deleted', props.timeline);
	dialog.value?.close();
}

onMounted(async () => {
	try {
		[lists.value, relays.value] = await Promise.all([
			misskeyApi('users/lists/list'),
			misskeyApi('relays/list'),
		]);
	} catch {
		// 一覧が取れなくても基本TLだけのカスタムTLは編集できる
	}
});
</script>

<style lang="scss" module>
.switchGrid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
	gap: 8px 16px;
}

.footer {
	display: flex;
	align-items: center;
	justify-content: flex-end;
	flex-wrap: wrap;
	gap: 8px;
}

.deleteConfirm {
	font-size: 0.9em;
	margin-right: auto;
}
</style>
