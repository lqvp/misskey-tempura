<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="_gaps_s">
	<div v-if="selectedRoles.length > 0" class="_gaps_s">
		<div v-for="role in selectedRoles" :key="role.id" :class="$style.roleItem">
			<MkRolePreview :class="$style.role" :role="role" :forModeration="true" :detailed="false" style="pointer-events: none;"/>
			<button class="_button" :class="$style.roleRemove" @click="removeRole(role.id)"><i class="ti ti-x"></i></button>
		</div>
	</div>
	<div v-else :class="$style.notSelected">{{ i18n.ts._roleSelectDialog.notSelected }}</div>
	<MkButton rounded @click="selectRoles"><i class="ti ti-plus"></i> {{ i18n.ts.selectRoles }}</MkButton>
</div>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue';
import * as Misskey from 'misskey-js';
import MkButton from '@/components/MkButton.vue';
import MkRolePreview from '@/components/MkRolePreview.vue';
import { misskeyApi } from '@/utility/misskey-api.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';

const props = defineProps<{
	modelValue: string[];
}>();

const emit = defineEmits<{
	(ev: 'update:modelValue', value: string[]): void;
}>();

const roles = ref<Misskey.entities.Role[]>([]);

const selectedRoles = computed(() => roles.value.filter(r => props.modelValue.includes(r.id)));

onMounted(async () => {
	roles.value = await misskeyApi('admin/roles/list', {});
	// 削除済み・条件付きへ変更済みのロールIDが残っていると保存時にバックエンドが拒否するため取り除く
	const assignableIds = roles.value.filter(r => r.target === 'manual').map(r => r.id);
	const pruned = props.modelValue.filter(id => assignableIds.includes(id));
	if (pruned.length !== props.modelValue.length) {
		emit('update:modelValue', pruned);
	}
});

async function selectRoles() {
	const result = await os.selectRole({
		initialRoleIds: props.modelValue,
		publicOnly: false,
		manualOnly: true,
		title: i18n.ts.inviteAssignRoles,
	});
	if (result.canceled) return;
	emit('update:modelValue', result.result.map(r => r.id));
	// ダイアログで選択されたロールが一覧キャッシュに無い場合に備えてマージする
	for (const role of result.result) {
		if (!roles.value.some(r => r.id === role.id)) roles.value.push(role);
	}
}

function removeRole(roleId: string) {
	emit('update:modelValue', props.modelValue.filter(id => id !== roleId));
}
</script>

<style lang="scss" module>
.roleItem {
	display: flex;
	align-items: center;
}

.role {
	flex: 1;
	min-width: 0;
}

.roleRemove {
	margin-left: 8px;
}

.notSelected {
	text-align: center;
	opacity: 0.7;
}
</style>
