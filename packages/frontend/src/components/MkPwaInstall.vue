<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<component :is="'install'" @installresult="onInstallResult">
	<span :class="$style.fallback">
		<i class="ti ti-info-circle"></i>
		{{ i18n.ts._pwaInstall.unsupported }}
	</span>
</component>
</template>

<script lang="ts" setup>
import { i18n } from '@/i18n.js';

const emit = defineEmits<{
	(ev: 'installresult', result: string): void;
}>();

function onInstallResult(event: Event) {
	emit('installresult', (event as Event & { result?: string }).result ?? 'unknown');
}
</script>

<style lang="scss" module>
.fallback {
	display: block;
	padding: 12px 14px;
	font-size: 90%;
	line-height: 1.5;
	background: var(--MI_THEME-infoBg);
	color: var(--MI_THEME-infoFg);
	border-radius: var(--MI-radius);

	> i {
		margin-right: 4px;
	}
}
</style>
