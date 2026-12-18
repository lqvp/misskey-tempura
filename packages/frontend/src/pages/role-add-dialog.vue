<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkModalWindow
	ref="dialog"
	:width="400"
	@close="dialog?.close()"
	@closed="$emit('closed')"
>
	<template v-if="!props.role" #header>
		<div :class="$style.header">
			<span>{{ i18n.ts.communityRole }}<span class="_beta">{{ i18n.ts.originalFeature }}</span></span>
			<XTabs :class="$style.tabs" :rootEl="dialog?.$el" :tab="tab" :tabs="headerTabs" @update:tab="key => tab = key"/>
		</div>
	</template>
	<template v-else #header>{{ i18n.ts.changes }}</template>

	<div v-if="tab === 'add'">
		<div class="_spacer" style="--MI_SPACER-marginMin: 20px; --MI_SPACER-marginMax: 28px;">
			<div class="_gaps_m">
				<div v-if="imgUrl != null" :class="$style.imgs">
					<div :class="$style.imgContainer">
						<img :src="imgUrl" :class="$style.img"/>
					</div>
				</div>
				<MkButton rounded style="margin: 0 auto;" @click="changeImage">{{ i18n.ts.selectFile }}</MkButton>
				<MkInput v-model="name">
					<template #label>{{ i18n.ts.name }}</template>
				</MkInput>
				<MkTextarea v-model="description">
					<template #label>{{ i18n.ts.description }}</template>
				</MkTextarea>
				<MkColorInput v-model="color">
					<template #label>{{ i18n.ts.color }}</template>
				</MkColorInput>
				<MkSwitch v-model="isPublic">{{ i18n.ts._role.isPublic }}</MkSwitch>
			</div>
		</div>
		<div :class="$style.footer">
			<MkButton primary rounded style="margin: 0 auto;" @click="done"><i class="ti ti-check"></i> {{ props.role ? i18n.ts.update : i18n.ts.create }}</MkButton>
		</div>
	</div>

	<div v-else-if="tab === 'manage'">
		<div class="_spacer" style="--MI_SPACER-marginMin: 20px; --MI_SPACER-marginMax: 28px;">
			<div class="_gaps_m">
				<div class="_gaps_s">
					<MkFoldableSection>
						<template #header>{{ i18n.ts.assignedRole }}</template>
						<div class="_gaps_s">
							<DialogRole v-for="role in assignedRoles" :key="role.id" :role="role" :isAssigned="true" @changed="refreshRoles"/>
						</div>
					</MkFoldableSection>
					<MkFoldableSection v-if="canAddRoles">
						<template #header>{{ i18n.ts.assignableRole }}</template>
						<div class="_gaps_s">
							<DialogRole v-for="role in assignableRoles" :key="role.id" :role="role" :isAssigned="false" @changed="refreshRoles"/>
						</div>
					</MkFoldableSection>
				</div>
			</div>
		</div>
	</div>
</MkModalWindow>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue';
import type * as Misskey from 'misskey-js';
import MkModalWindow from '@/components/MkModalWindow.vue';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import * as os from '@/os';
import { i18n } from '@/i18n';
import MkSwitch from '@/components/MkSwitch.vue';
import { selectFile } from '@/utility/drive.js';
import XTabs from '@/components/global/MkPageHeader.tabs.vue';
import MkFoldableSection from '@/components/MkFoldableSection.vue';
import MkColorInput from '@/components/MkColorInput.vue';
import MkTextarea from '@/components/MkTextarea.vue';
import DialogRole from '@/pages/DialogRole.vue';
import { misskeyApi } from '@/utility/misskey-api.js';
import { $i } from '@/i.js';

const props = defineProps<{
	role?: Misskey.entities.Role,
}>();

const dialog = ref<InstanceType<typeof MkModalWindow> | undefined>(undefined);
const name = ref(props.role?.name ?? '');
const description = ref(props.role?.description ?? '');
const color = ref<string | null>(props.role == null ? '#000000' : props.role.color);
const isPublic = ref(props.role?.isPublic ?? false);
const imgUrl = ref<string | null>(props.role?.iconUrl ?? null);
const assignedRoles = ref<Misskey.entities.Role[]>([]);
const assignableRoles = ref<Misskey.entities.Role[]>([]);
const canCreateRole = computed(() => $i?.policies.canCreateRole === true);
const canAddRoles = computed(() => $i?.policies.canAddRoles === true);

const tab = ref(props.role == null && !canCreateRole.value ? 'manage' : 'add');
const headerTabs = computed(() => {
	const tabs: { key: string; title: string; }[] = [];
	if (canCreateRole.value) {
		tabs.push({
			key: 'add',
			title: i18n.ts.add,
		});
	}
	tabs.push({
		key: 'manage',
		title: i18n.ts.manage,
	});
	return tabs;
});

type CommunityRoleFormValues = {
	name: string;
	description: string;
	iconUrl: string | null;
	color: string | null;
	isPublic: boolean;
};

const emit = defineEmits<{
	(ev: 'done', v: { deleted?: boolean; updated?: CommunityRoleFormValues & { roleId: string }; created?: Misskey.entities.Role }): void,
	(ev: 'closed'): void
}>();

onMounted(() => {
	if (props.role == null) void refreshRoles();
});

let refreshRolesVersion = 0;

async function refreshRoles() {
	const version = ++refreshRolesVersion;
	const [assigned, publicRoles] = await Promise.all([
		misskeyApi('roles/list', { assignedOnly: true }),
		canAddRoles.value ? misskeyApi('roles/list', { communityPublicOnly: true }) : Promise.resolve([]),
	]);
	if (version !== refreshRolesVersion) return;
	assignedRoles.value = assigned;
	assignableRoles.value = publicRoles.filter(role => !assigned.some(assignedRole => assignedRole.id === role.id));
}

async function changeImage(ev: PointerEvent) {
	const anchorCandidate = ev.currentTarget ?? ev.target;
	const anchorElement = anchorCandidate instanceof HTMLElement ? anchorCandidate : null;
	const file = await selectFile({
		anchorElement,
		multiple: false,
	});
	if (file != null) {
		imgUrl.value = file.url ?? file.thumbnailUrl ?? null;
	}
}

async function done() {
	if (props.role == null && !canCreateRole.value) return;

	const params: CommunityRoleFormValues = {
		name: name.value,
		description: description.value,
		iconUrl: imgUrl.value,
		color: color.value,
		isPublic: isPublic.value,
	};

	if (props.role) {
		await os.apiWithDialog('roles/update', {
			roleId: props.role.id,
			...params,
		});

		emit('done', {
			updated: {
				roleId: props.role.id,
				...params,
			},
		});
	} else {
		const created = await os.apiWithDialog('roles/add', params);

		emit('done', {
			created: created,
		});
	}
	dialog.value?.close();
}
</script>

<style lang="scss" module>
.header {
	display: flex;
	gap: 10px;
}

.imgs {
	display: flex;
	gap: 8px;
	flex-wrap: wrap;
	justify-content: center;
}

.imgContainer {
	padding: 8px;
	border-radius: 6px;
}

.img {
	display: block;
	height: 64px;
	width: 64px;
	object-fit: contain;
}

.footer {
	position: sticky;
	bottom: 0;
	left: 0;
	padding: 12px;
	border-top: solid 0.5px var(--MI_THEME-divider);
	-webkit-backdrop-filter: var(--blur, blur(15px));
	backdrop-filter: var(--blur, blur(15px));
}

.tabs:first-child {
	margin-left: auto;
	padding: 0 12px;
}

.tabs {
	pointer-events: auto;
	margin-right: auto;
}
</style>
