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
					<MkSwitch v-for="list in lists" :key="list.id" :modelValue="listIds.includes(list.id)" :disabled="listIds.length >= 32 && !listIds.includes(list.id)" @update:modelValue="toggleListId(list.id, $event)">{{ list.name }}</MkSwitch>
				</div>
			</MkFolder>

			<MkFolder v-if="relays.length > 0">
				<template #icon><i class="ti ti-planet"></i></template>
				<template #label>{{ i18n.ts.relays }}</template>

				<div class="_gaps">
					<MkSwitch v-for="relay in relays" :key="relay.id" :modelValue="relayIds.includes(relay.id)" :disabled="relayIds.length >= 32 && !relayIds.includes(relay.id)" @update:modelValue="toggleRelayId(relay.id, $event)">{{ relay.inbox }}</MkSwitch>
				</div>
			</MkFolder>

			<MkFolder :defaultOpen="true">
				<template #icon><i class="ti ti-filter"></i></template>
				<template #label>{{ i18n.ts.filter }}</template>

				<div class="_gaps">
					<div :class="$style.userFilter">
						<div :class="$style.userFilterHeader">
							<span>{{ i18n.ts._customTimeline.usersToShow }}</span>
							<MkButton small rounded :disabled="selectedUserIds.length >= 32" @click="addUser"><i class="ti ti-plus"></i> {{ i18n.ts.selectUser }}</MkButton>
						</div>
						<div v-if="selectedUserEntries.length > 0" :class="$style.selectedUsers">
							<div v-for="entry in selectedUserEntries" :key="entry.id" :class="$style.selectedUser">
								<template v-if="entry.user">
									<MkAvatar :class="$style.userAvatar" :user="entry.user"/>
									<MkUserName :class="$style.userName" :user="entry.user"/>
								</template>
								<template v-else>
									<i class="ti ti-user-question" :class="$style.unknownUserIcon"></i>
									<span :class="$style.userName">{{ entry.id }}</span>
								</template>
								<button class="_button" :class="$style.userRemove" :title="i18n.ts.remove" @click="removeUser(entry.id)"><i class="ti ti-x"></i></button>
							</div>
						</div>
						<span :class="$style.userFilterCaption">{{ i18n.ts._customTimeline.usersCaption }}</span>
					</div>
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
					<MkSelect v-model="renoteFilter" :items="renoteFilterDef">
						<template #label>{{ i18n.ts._customTimeline.renoteFilter }}</template>
					</MkSelect>
					<MkSelect v-model="replyFilter" :items="replyFilterDef">
						<template #label>{{ i18n.ts._customTimeline.replyFilter }}</template>
					</MkSelect>
					<MkSelect v-model="fileFilter" :items="fileFilterDef">
						<template #label>{{ i18n.ts._customTimeline.fileFilter }}</template>
					</MkSelect>
					<MkSelect v-for="filter in extraFilters" :key="filter.key" v-model="filter.model.value" :items="filterOptions">
						<template #label>{{ filter.label }}</template>
					</MkSelect>
					<MkSelect v-model="visibilityFilter" :items="visibilityFilterDef">
						<template #label>{{ i18n.ts._customTimeline.visibilityFilter }}</template>
					</MkSelect>
					<MkSwitch v-model="withSensitive">{{ i18n.ts.withSensitive }}</MkSwitch>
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
import * as Misskey from 'misskey-js';
import MkModalWindow from '@/components/MkModalWindow.vue';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import MkTextarea from '@/components/MkTextarea.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import MkFolder from '@/components/MkFolder.vue';
import MkSelect from '@/components/MkSelect.vue';
import type { CustomTimeline } from '@/timelines.js';
import { customTimelineFileFilter, customTimelineHasSource, customTimelineRenoteFilter, customTimelineReplyFilter } from '@/timelines.js';
import { i18n } from '@/i18n.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { genId } from '@/utility/id.js';
import { useMkSelect } from '@/composables/use-mkselect.js';
import * as os from '@/os.js';

const props = defineProps<{
	timeline?: CustomTimeline;
}>();

const emit = defineEmits<{
	(ev: 'saved', value: CustomTimeline): void;
	(ev: 'deleted', value: CustomTimeline): void;
	(ev: 'closed'): void;
}>();

const KEYWORDS_MAX_COUNT = 32;
const KEYWORD_MAX_LENGTH = 128;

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
const selectedUserIds = ref([...(props.timeline?.userIds ?? [])]);
const selectedUsers = ref<Misskey.entities.UserLite[]>([]);
const withSensitive = ref(props.timeline?.withSensitive ?? true);
const filterOptions: { label: string; value: 'all' | 'exclude' | 'only' }[] = [
	{ label: i18n.ts._customTimeline.filterAll, value: 'all' },
	{ label: i18n.ts._customTimeline.filterExclude, value: 'exclude' },
	{ label: i18n.ts._customTimeline.filterOnly, value: 'only' },
];
const {
	model: renoteFilter,
	def: renoteFilterDef,
} = useMkSelect({
	items: [...filterOptions],
	initialValue: customTimelineRenoteFilter(props.timeline),
});
const {
	model: replyFilter,
	def: replyFilterDef,
} = useMkSelect({
	items: [
		{ label: i18n.ts._customTimeline.filterInclude, value: 'include' },
		{ label: i18n.ts._customTimeline.filterExclude, value: 'exclude' },
		{ label: i18n.ts._customTimeline.filterOnly, value: 'only' },
	],
	initialValue: customTimelineReplyFilter(props.timeline),
});
const {
	model: fileFilter,
	def: fileFilterDef,
} = useMkSelect({
	items: [...filterOptions],
	initialValue: customTimelineFileFilter(props.timeline),
});
const extraFilterKeys = ['localOnly', 'cw', 'poll', 'quote', 'channel'] as const;
const extraFilters = extraFilterKeys.map(key => {
	const { model } = useMkSelect({ items: [...filterOptions], initialValue: props.timeline?.[`${key}Filter` as const] ?? 'all' });
	return { key, model, label: i18n.ts._customTimeline[`${key}Filter` as const] };
});
const {
	model: visibilityFilter,
	def: visibilityFilterDef,
} = useMkSelect({
	items: [
		{ label: i18n.ts._customTimeline.filterAll, value: 'all' },
		{ label: i18n.ts._visibility.public, value: 'public' },
		{ label: i18n.ts._visibility.public_non_ltl, value: 'public_non_ltl' },
		{ label: i18n.ts._visibility.home, value: 'home' },
		{ label: i18n.ts._visibility.followers, value: 'followers' },
		{ label: i18n.ts._visibility.specified, value: 'specified' },
	],
	initialValue: props.timeline?.visibilityFilter ?? 'all',
});
const selectedUserEntries = computed(() => selectedUserIds.value.map(id => ({
	id,
	user: selectedUsers.value.find(user => user.id === id),
})));
const confirmingDelete = ref(false);
const lists = ref<{ id: string; name: string }[]>([]);
const relays = ref<{ id: string; inbox: string }[]>([]);

const canSave = computed(() => name.value.trim() !== '' && customTimelineHasSource(draft()) && validKeywords(includeKeywordsText.value) && validKeywords(excludeKeywordsText.value));

function lines(value: string): string[] {
	return value.split('\n').map(x => x.trim()).filter(x => x !== '');
}

function validKeywords(value: string): boolean {
	const keywords = lines(value);
	return keywords.length <= KEYWORDS_MAX_COUNT && keywords.every(keyword => Array.from(keyword).length <= KEYWORD_MAX_LENGTH);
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
		userIds: [...selectedUserIds.value],
		renoteFilter: renoteFilter.value ?? 'all',
		replyFilter: replyFilter.value ?? 'exclude',
		fileFilter: fileFilter.value ?? 'all',
		localOnlyFilter: extraFilters.find(x => x.key === 'localOnly')?.model.value ?? 'all',
		cwFilter: extraFilters.find(x => x.key === 'cw')?.model.value ?? 'all',
		pollFilter: extraFilters.find(x => x.key === 'poll')?.model.value ?? 'all',
		quoteFilter: extraFilters.find(x => x.key === 'quote')?.model.value ?? 'all',
		channelFilter: extraFilters.find(x => x.key === 'channel')?.model.value ?? 'all',
		visibilityFilter: visibilityFilter.value ?? 'all',
		withSensitive: withSensitive.value,
	};
}

function toggleListId(id: string, enabled: boolean) {
	if (enabled && listIds.value.length >= 32) return;
	listIds.value = enabled ? [...new Set([...listIds.value, id])] : listIds.value.filter(x => x !== id);
}

function toggleRelayId(id: string, enabled: boolean) {
	if (enabled && relayIds.value.length >= 32) return;
	relayIds.value = enabled ? [...new Set([...relayIds.value, id])] : relayIds.value.filter(x => x !== id);
}

async function addUser() {
	if (selectedUserIds.value.length >= 32) return;
	const user = await os.selectUser({ includeSelf: true });
	if (!selectedUserIds.value.includes(user.id)) {
		selectedUserIds.value = [...selectedUserIds.value, user.id];
		selectedUsers.value = [...selectedUsers.value, user];
	}
}

function removeUser(id: string) {
	selectedUserIds.value = selectedUserIds.value.filter(userId => userId !== id);
	selectedUsers.value = selectedUsers.value.filter(user => user.id !== id);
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
		const userIds = props.timeline?.userIds ?? [];
		const [listsResult, relaysResult, usersResult] = await Promise.allSettled([
			misskeyApi('users/lists/list'),
			misskeyApi('relays/list'),
			userIds.length > 0 ? misskeyApi('users/show', { userIds }) as Promise<Misskey.entities.UserLite[]> : Promise.resolve([]),
		]);
		if (listsResult.status === 'fulfilled') {
			lists.value = listsResult.value;
			const existingListIds = new Set(lists.value.map(x => x.id));
			listIds.value = listIds.value.filter(x => existingListIds.has(x));
		}
		if (relaysResult.status === 'fulfilled') {
			relays.value = relaysResult.value;
			const existingRelayIds = new Set(relays.value.map(x => x.id));
			relayIds.value = relayIds.value.filter(x => existingRelayIds.has(x));
		}
		if (usersResult.status === 'fulfilled') selectedUsers.value = usersResult.value;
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

.userFilter {
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.userFilterHeader {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	font-size: 0.9em;
}

.userFilterCaption {
	font-size: 0.8em;
	color: var(--MI_THEME-fgTransparentWeak);
}

.selectedUsers {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
}

.selectedUser {
	display: flex;
	align-items: center;
	gap: 6px;
	max-width: 100%;
	padding: 4px 6px 4px 4px;
	border-radius: 999px;
	background: var(--MI_THEME-buttonBg);
}

.userAvatar {
	width: 24px;
	height: 24px;
}

.userName {
	max-width: 180px;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.userRemove {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 24px;
	height: 24px;
	border-radius: 999px;
	color: var(--MI_THEME-fgTransparentWeak);
}

.unknownUserIcon {
	width: 24px;
	height: 24px;
	display: inline-flex;
	align-items: center;
	justify-content: center;
}

.userRemove:hover {
	color: var(--MI_THEME-error);
}
</style>
