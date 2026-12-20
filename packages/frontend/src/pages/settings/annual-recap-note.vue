<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<article :class="[$style.root, { [$style.embedded]: depth > 0, [$style.compact]: compact }]">
	<header :class="$style.header">
		<MkAvatar :class="$style.avatar" :user="note.user" :link="false" :preview="false"/>
		<div :class="$style.account">
			<MkUserName :user="note.user" :class="$style.name" :nowrap="true"/>
			<MkAcct :user="note.user" :class="$style.acct"/>
		</div>
		<MkTime :time="note.createdAt" mode="absolute" :class="$style.time"/>
	</header>

	<div v-if="note.cw" :class="$style.cw">
		<MkMfm :text="note.cw" :author="note.user" :emojiUrls="note.emojis" :nyaize="'respect'"/>
	</div>
	<div v-if="cwContentHidden" :class="$style.sensitiveNotice">
		<i class="ti ti-eye-off"></i>
		{{ i18n.ts._annualRecap.cwContentHidden }}
	</div>
	<div v-if="note.text && !cwContentHidden" ref="textElement" :class="$style.text">
		<MkMfm :text="note.text" :author="note.user" :emojiUrls="note.emojis" :nyaize="'respect'" :plain="depth > 0"/>
		<span v-if="compact && textClamped" :class="$style.clampEllipsis">…</span>
	</div>

	<div v-if="visiblePollChoices.length > 0 && !cwContentHidden" :class="$style.poll">
		<div v-for="choice in visiblePollChoices" :key="choice.text" :class="$style.pollChoice">
			<div :class="$style.pollMeter" :style="{ width: `${pollTotal > 0 ? (choice.votes / pollTotal) * 100 : 0}%` }"></div>
			<MkMfm :class="$style.pollText" :text="choice.text" :author="note.user" :nyaize="'respect'" :plain="true"/>
			<span :class="$style.pollVotes">{{ choice.votes }}</span>
		</div>
	</div>

	<div v-if="visibleFiles.length > 0 && !cwContentHidden" :class="[$style.files, { [$style.filesSingle]: visibleFiles.length === 1 }]">
		<template v-for="file in visibleFiles" :key="file.id">
			<img v-if="file.type.startsWith('image/')" :class="$style.file" :src="file.thumbnailUrl ?? file.url" :alt="file.comment ?? ''">
			<video v-else-if="file.type.startsWith('video/')" :class="$style.file" :src="file.url" :poster="file.thumbnailUrl ?? undefined" muted playsinline preload="none"></video>
			<div v-else :class="[$style.file, $style.fileFallback]">
				<i class="ti ti-file"></i>
			</div>
		</template>
	</div>
	<div v-if="sensitiveFileCount > 0 && !cwContentHidden" :class="$style.sensitiveNotice">
		<i class="ti ti-eye-off"></i>
		{{ i18n.tsx._annualRecap.sensitiveMediaHidden({ count: sensitiveFileCount }) }}
	</div>

	<div v-if="note.renote && depth === 0 && !cwContentHidden" :class="$style.quote">
		<AnnualRecapNote :note="note.renote" :depth="depth + 1" :compact="compact"/>
	</div>
</article>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, onUpdated, ref, useTemplateRef } from 'vue';
import type * as Misskey from 'misskey-js';
import MkMfm from '@/components/global/MkMfm.js';
import { i18n } from '@/i18n.js';

const props = withDefaults(defineProps<{
	note: Misskey.entities.Note;
	depth?: number;
	compact?: boolean;
}>(), {
	depth: 0,
	compact: false,
});

const files = computed(() => props.note.files ?? []);
const cwContentHidden = computed(() => props.note.cw != null);
const textElement = useTemplateRef('textElement');
const textClamped = ref(false);

function updateTextClamped() {
	const content = textElement.value?.firstElementChild;
	textClamped.value = content instanceof HTMLElement && content.scrollHeight > content.clientHeight + 1;
}

onMounted(() => {
	updateTextClamped();
	window.document.fonts.addEventListener('loadingdone', updateTextClamped);
});
onUpdated(updateTextClamped);
onBeforeUnmount(() => {
	window.document.fonts.removeEventListener('loadingdone', updateTextClamped);
});
const visibleFiles = computed(() => {
	if (props.compact && props.depth > 0) return [];
	return files.value.filter(file => !file.isSensitive).slice(0, props.compact ? 2 : 4);
});
const sensitiveFileCount = computed(() => props.compact && props.depth > 0 ? 0 : files.value.filter(file => file.isSensitive).length);
const visiblePollChoices = computed(() => {
	if (props.compact && props.depth > 0) return [];
	const choices = props.note.poll?.choices ?? [];
	return props.compact ? choices.slice(0, 3) : choices;
});
const pollTotal = computed(() => props.note.poll?.choices.reduce((total, choice) => total + choice.votes, 0) ?? 0);
</script>

<style lang="scss" module>
.root {
	position: relative;
	padding: 16px 18px;
	background: var(--MI_THEME-panel);
	border: solid 1px var(--MI_THEME-divider);
	border-radius: var(--MI-radius);
	overflow: hidden;
}

.embedded {
	padding: 10px 12px;
	background: transparent;
	border-radius: calc(var(--MI-radius) / 1.5);
}

.compact {
	padding: 10px 12px;
}

.compact.embedded {
	padding: 8px 10px;
}

.compact .avatar {
	width: 28px;
	height: 28px;
}

.compact .text {
	font-size: 88%;
}

.compact .text > span {
	-webkit-line-clamp: 3;
}

.compact .file {
	height: 74px;
}

.compact .filesSingle .file {
	height: 88px;
}

.compact .cw > span {
	display: -webkit-box;
	overflow: hidden;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
}

.compact .quote {
	margin-top: 8px;
	max-height: 76px;
	overflow: hidden;
}

.compact .time {
	font-size: 72%;
}

.compact .poll {
	font-size: 86%;
}

.header {
	display: flex;
	align-items: center;
	gap: 10px;
	min-width: 0;
}

.avatar {
	width: 42px;
	height: 42px;
	flex-shrink: 0;
}

.embedded .avatar {
	width: 28px;
	height: 28px;
}

.account {
	display: flex;
	align-items: baseline;
	gap: 8px;
	min-width: 0;
	flex: 1;
}

.name {
	max-width: 45%;
	overflow: hidden;
	font-weight: bold;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.acct {
	overflow: hidden;
	color: color-mix(in srgb, var(--MI_THEME-fg) 65%, transparent);
	font-size: 85%;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.time {
	flex-shrink: 0;
	color: color-mix(in srgb, var(--MI_THEME-fg) 60%, transparent);
	font-size: 80%;
}

.cw {
	margin-top: 10px;
	font-weight: bold;
}

.compact .cw {
	margin-top: 8px;
}

.text {
	position: relative;
	margin-top: 8px;
	overflow: hidden;
	overflow-wrap: break-word;
}

.clampEllipsis {
	position: absolute;
	right: 0;
	bottom: 0;
	padding-left: 24px;
	background: linear-gradient(to right, transparent, var(--MI_THEME-panel) 45%);
}

.text > span {
	display: -webkit-box;
	overflow: hidden;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 6;
}

.embedded .text > span {
	-webkit-line-clamp: 3;
	font-size: 92%;
}

.poll {
	display: grid;
	gap: 6px;
	margin-top: 10px;
}

.pollChoice {
	position: relative;
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 10px;
	padding: 7px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: calc(var(--MI-radius) / 1.5);
	overflow: hidden;
}

.pollMeter {
	position: absolute;
	inset: 0 auto 0 0;
	background: var(--MI_THEME-accentedBg);
}

.pollText,
.pollVotes {
	position: relative;
}

.pollVotes {
	font-size: 82%;
	font-weight: bold;
}

.files {
	display: grid;
	grid-template-columns: repeat(2, 1fr);
	gap: 6px;
	margin-top: 10px;
}

.filesSingle {
	grid-template-columns: 1fr;
}

.file {
	width: 100%;
	height: 150px;
	border-radius: calc(var(--MI-radius) / 1.5);
	object-fit: cover;
	background: var(--MI_THEME-bg);
}

.filesSingle .file {
	height: 190px;
}

.fileFallback {
	display: flex;
	align-items: center;
	justify-content: center;
	border: solid 1px var(--MI_THEME-divider);
	color: color-mix(in srgb, var(--MI_THEME-fg) 55%, transparent);
	font-size: 200%;
}

.sensitiveNotice {
	display: flex;
	align-items: center;
	gap: 6px;
	margin-top: 8px;
	color: color-mix(in srgb, var(--MI_THEME-fg) 70%, transparent);
	font-size: 82%;
}

.quote {
	margin-top: 10px;
}
</style>
