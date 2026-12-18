<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<component
	:is="'install'"
	:class="{ [$style.install]: isInstallElementSupported }"
	@installresult="onInstallResult"
	@promptaction="onPromptAction"
>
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

const isInstallElementSupported = typeof window !== 'undefined' && 'HTMLInstallElement' in window;

function onInstallResult(event: Event) {
	emit('installresult', (event as Event & { result?: string }).result ?? 'unknown');
}

function onPromptAction() {
	emit('installresult', 'success');
}
</script>

<style lang="scss" module>
.install {
	align-self: flex-start;
	width: fit-content;
	padding: 7px 14px;
	border: none;
	border-radius: 5px;
	font-family: inherit;
	font-size: max(13px, 0.95em);
	font-weight: normal;
	// <install> はコントラスト比 3:1 以上かつ文字・背景とも不透明 (alpha=1) が必要なため、
	// 半透明テーマでも alpha を 1 に固定し、明度をクランプして視認性を確保する
	--pwa-install-panel: rgb(from var(--MI_THEME-panel) r g b / 1);
	--pwa-install-fg: rgb(from var(--MI_THEME-fg) r g b / 1);
	color: hsl(from var(--pwa-install-fg) h s min(l, 42) / 1);
	background-color: color-mix(in srgb, var(--pwa-install-panel) 93%, var(--pwa-install-fg));
	cursor: pointer;

	&:hover {
		background-color: color-mix(in srgb, var(--pwa-install-panel) 88%, var(--pwa-install-fg));
	}

	&:active {
		background-color: color-mix(in srgb, var(--pwa-install-panel) 85%, var(--pwa-install-fg));
	}
}

:global(html[data-color-scheme="dark"]) .install {
	color: hsl(from var(--pwa-install-fg) h s max(l, 75) / 1);
}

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
