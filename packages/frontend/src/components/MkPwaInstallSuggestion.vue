<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="_panel _shadow" :class="$style.root">
	<div :class="$style.icon">
		<i class="ti ti-download"></i>
	</div>
	<div :class="$style.main">
		<div :class="$style.title">{{ i18n.ts._pwaInstall.suggestionTitle }}</div>
		<div :class="$style.text">{{ i18n.ts._pwaInstall.description }}</div>
		<div class="_buttons" :class="$style.actions">
			<MkPwaInstall @installresult="onInstallResult"/>
			<MkButton @click="close">{{ i18n.ts.later }}</MkButton>
		</div>
	</div>
	<button class="_button" :class="$style.close" :aria-label="i18n.ts.close" @click="close"><i class="ti ti-x"></i></button>
</div>
</template>

<script lang="ts" setup>
import MkButton from '@/components/MkButton.vue';
import MkPwaInstall from '@/components/MkPwaInstall.vue';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import { store } from '@/store.js';

const emit = defineEmits<{
	(ev: 'closed'): void;
}>();

const zIndex = os.claimZIndex('low');

function close() {
	store.set('showPwaInstallSuggestion', false);
	emit('closed');
}

function onInstallResult(result: string) {
	if (result === 'success') {
		os.toast(i18n.ts._pwaInstall.installed);
		close();
	}
}
</script>

<style lang="scss" module>
.root {
	position: fixed;
	z-index: v-bind(zIndex);
	bottom: var(--MI-margin);
	left: 0;
	right: 0;
	margin: auto;
	box-sizing: border-box;
	width: calc(100% - (var(--MI-margin) * 2));
	max-width: 520px;
	display: flex;
}

.icon {
	display: flex;
	align-items: center;
	justify-content: center;
	width: 96px;
	color: var(--MI_THEME-accent);
	font-size: 34px;
}

@media (max-width: 500px) {
	.icon {
		width: 76px;
		font-size: 28px;
	}
}

.main {
	padding: 22px 22px 22px 0;
	flex: 1;
	min-width: 0;
}

.close {
	position: absolute;
	top: 8px;
	right: 8px;
	padding: 8px;
}

.title {
	font-weight: bold;
}

.text {
	margin: 0.7em 0 1em 0;
	font-size: 0.9em;
	line-height: 1.5;
	color: var(--MI_THEME-fg);
}

.actions {
	align-items: center;
}
</style>
