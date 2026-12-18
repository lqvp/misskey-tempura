<!--
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
	<button v-adaptive-bg type="button" class="_panel" :class="$style.root" :style="{ '--color': role.color ?? undefined }" @click="roleAction">
		<div :class="$style.title">
			<span :class="$style.icon">
				<template v-if="role.iconUrl">
					<img :class="$style.badge" :src="getProxiedImageUrl(role.iconUrl, 'preview')"/>
				</template>
			</span>
			<span :class="$style.name">{{ role.name }}</span>
		</div>
	</button>
</template>

<script lang="ts" setup>
import { defineAsyncComponent } from 'vue';
import type * as Misskey from 'misskey-js';
import * as os from '@/os';
import { i18n } from '@/i18n';
import { getProxiedImageUrl } from '@/utility/media-proxy.js';

const props = defineProps<{
	role: Misskey.entities.Role,
	isAssigned: boolean,
}>();

const emit = defineEmits<{
	(ev: 'changed'): void,
}>();

function openEditor() {
	const { dispose } = os.popup(defineAsyncComponent(() => import('./role-add-dialog.vue')), {
		role: props.role,
	}, {
		done: () => {
			emit('changed');
			dispose();
		},
		closed: () => dispose(),
	});
}

function roleAction(ev: PointerEvent) {
	os.popupMenu([{
		type: 'label',
		text: props.role.name,
	},
	...(props.role.target === 'manual' ? [
		props.isAssigned ? {
			text: i18n.ts.unassign,
			icon: 'ti ti-minus',
			action: async () => {
				const { canceled } = await os.confirm({
					type: 'warning',
					text: i18n.tsx.removeAreYouSure({ x: props.role.name }),
				});
				if (canceled) return;

				await os.apiWithDialog('roles/unassign', {
					roleId: props.role.id,
				});
				emit('changed');
			},
		} : {
			text: i18n.ts.assign,
			icon: 'ti ti-plus',
			action: async () => {
				await os.apiWithDialog('roles/assign', {
					roleId: props.role.id,
				});
				emit('changed');
			},
		},
	] : []),
	...(props.role.isOwner ? [{
		text: i18n.ts.edit,
		icon: 'ti ti-edit',
		action: openEditor,
	}] : [])], ev.currentTarget ?? ev.target);
}
</script>

<style lang="scss" module>
.root {
	display: block;
	padding: 16px 20px;
	border-left: solid 6px var(--color);
	border-top: none;
	border-bottom: none;
	border-right: none;
}

.title {
	display: flex;
}

.icon {
	margin-right: 8px;
}

.badge {
	height: 1.3em;
	vertical-align: -20%;
}

.name {
	font-weight: bold;
	min-width: 0;
}
</style>
