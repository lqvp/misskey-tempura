<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<template v-for="item in actions" :key="item">
	<button v-if="!isHidden(item)" v-tooltip="bottomItemDef[item].title" class="_button" :class="[buttonClass, { [activeButtonClass]: isActive(item) }]" @click="runAction(item, $event)">
		<i class="ti" :class="bottomItemDef[item].icon"></i>
	</button>
</template>
</template>

<script lang="ts" setup>
import { unref } from 'vue';
import { bottomItemDef } from '@/utility/post-form.js';
import type { PostFormActionKey } from '@/utility/post-form.js';
import type { PostFormFooterActionRegistry } from '@/types/post-form.js';

const props = defineProps<{
	actions: readonly PostFormActionKey[];
	actionRegistry: PostFormFooterActionRegistry;
	buttonClass: string;
	activeButtonClass: string;
}>();

function isHidden(item: PostFormActionKey): boolean {
	return unref(props.actionRegistry[item].hide) ?? false;
}

function isActive(item: PostFormActionKey): boolean {
	return unref(props.actionRegistry[item].active) ?? false;
}

function runAction(item: PostFormActionKey, ev: MouseEvent) {
	props.actionRegistry[item].action?.(ev);
}
</script>
