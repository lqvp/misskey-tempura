<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div
	:class="[$style.root, { [$style.active]: active }]"
	role="button"
	tabindex="0"
	@click="emit('click')"
	@keydown.enter="emit('click')"
	@keydown.space.prevent="emit('click')"
>
	<div v-if="decoration.isRemote" v-tooltip="decoration.host ?? i18n.ts.remote" :class="$style.remoteLabel">{{ decoration.host ?? i18n.ts.remote }}</div>
	<div :class="$style.name"><MkCondensedLine :minScale="0.5">{{ decoration.name }}</MkCondensedLine></div>
	<MkAvatar style="width: 60px; height: 60px;" :user="$i" :decorations="[{ url: decoration.url, angle, flipH, offsetX, offsetY, showBehind }]" forceShowDecoration/>
	<i v-if="locked" :class="$style.lock" class="ti ti-lock"></i>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { ensureSignin } from '@/i.js';
import { i18n } from '@/i18n.js';

const $i = ensureSignin();

const props = defineProps<{
	active?: boolean;
	decoration: {
		id: string;
		url: string;
		name: string;
		roleIdsThatCanBeUsedThisDecoration: string[];
		host?: string | null;
		isRemote?: boolean;
	};
	angle?: number;
	flipH?: boolean;
	offsetX?: number;
	offsetY?: number;
	showBehind?: boolean;
}>();

const emit = defineEmits<{
	(ev: 'click'): void;
}>();

const locked = computed(() => props.decoration.roleIdsThatCanBeUsedThisDecoration.length > 0 && !$i.roles.some(r => props.decoration.roleIdsThatCanBeUsedThisDecoration.includes(r.id)));
</script>

<style lang="scss" module>
.root {
	position: relative;
	cursor: pointer;
	padding: 16px 16px 28px 16px;
	border: solid 2px var(--MI_THEME-divider);
	border-radius: 8px;
	text-align: center;
	font-size: 90%;
	overflow: clip;
	contain: content;
}

.active {
	background-color: var(--MI_THEME-accentedBg);
	border-color: var(--MI_THEME-accent);
}

.remoteLabel {
	position: absolute;
	z-index: 11;
	top: 12px;
	left: -34px;
	width: 120px;
	padding: 2px 0;
	background: var(--MI_THEME-accent);
	color: var(--MI_THEME-fgOnAccent);
	text-align: center;
	font-size: 75%;
	font-weight: bold;
	transform: rotate(-45deg);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.name {
	position: relative;
	z-index: 10;
	font-weight: bold;
	margin-bottom: 20px;
}

.lock {
	position: absolute;
	bottom: 12px;
	right: 12px;
	color: var(--MI_THEME-warn);
}
</style>
