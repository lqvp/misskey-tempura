<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkModalWindow
	ref="dialog"
	:width="560"
	:height="620"
	@close="dialog?.close()"
	@closed="emit('closed')"
>
	<template #header>{{ i18n.ts._llm.postReview }}</template>
	<div class="_spacer" style="--MI_SPACER-min: 16px; --MI_SPACER-max: 24px;">
		<div class="_gaps">
			<MkInfo v-if="review.summary">{{ review.summary }}</MkInfo>

			<section v-if="review.suggestions.length > 0" :class="$style.section">
				<h3 :class="$style.heading">{{ i18n.ts._llm.postReviewSuggestions }}</h3>
				<ul :class="$style.list">
					<li v-for="suggestion in review.suggestions" :key="suggestion">{{ suggestion }}</li>
				</ul>
			</section>

			<section v-if="review.cw.needed" :class="$style.section">
				<h3 :class="$style.heading">{{ i18n.ts._llm.postReviewCw }}</h3>
				<p v-if="review.cw.reason" :class="$style.text">{{ review.cw.reason }}</p>
				<p v-if="review.cw.suggestion" :class="$style.cwSuggestion">{{ review.cw.suggestion }}</p>
				<MkButton v-if="review.cw.suggestion" primary small @click="applyCw">{{ i18n.ts._llm.applyCw }}</MkButton>
			</section>

			<section v-if="review.altTexts.length > 0" :class="$style.section">
				<h3 :class="$style.heading">{{ i18n.ts._llm.postReviewAltTexts }}</h3>
				<div v-for="alt in review.altTexts" :key="alt.fileIndex" :class="$style.altItem">
					<MkDriveFileThumbnail v-if="fileFor(alt.fileIndex)" :file="fileFor(alt.fileIndex)!" fit="cover" :class="$style.thumbnail"/>
					<div :class="$style.altBody">
						<div :class="$style.fileName">{{ fileFor(alt.fileIndex)?.name ?? `#${alt.fileIndex}` }}</div>
						<div :class="$style.text">{{ alt.alt }}</div>
						<MkButton v-if="fileFor(alt.fileIndex)" small @click="applyAlt(alt)">{{ i18n.ts._llm.applyAltText }}</MkButton>
					</div>
				</div>
			</section>

			<MkInfo v-if="review.suggestions.length === 0 && !review.cw.needed && review.altTexts.length === 0">
				{{ i18n.ts._llm.postReviewNoIssues }}
			</MkInfo>
		</div>
	</div>
</MkModalWindow>
</template>

<script lang="ts" setup>
import { useTemplateRef } from 'vue';
import * as Misskey from 'misskey-js';
import MkModalWindow from '@/components/MkModalWindow.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkButton from '@/components/MkButton.vue';
import MkDriveFileThumbnail from '@/components/MkDriveFileThumbnail.vue';
import { i18n } from '@/i18n.js';
import type { PostReviewAltText, PostReviewResult } from '@tempura/frontend/utility/tempura-script/post-review.js';

const props = defineProps<{
	review: PostReviewResult;
	files: Misskey.entities.DriveFile[];
}>();

const emit = defineEmits<{
	(ev: 'applyCw', value: string): void;
	(ev: 'applyAlt', fileIndex: number, value: string): void;
	(ev: 'closed'): void;
}>();

const dialog = useTemplateRef('dialog');

function fileFor(fileIndex: number): Misskey.entities.DriveFile | undefined {
	return props.files[fileIndex - 1];
}

function applyCw() {
	emit('applyCw', props.review.cw.suggestion);
}

function applyAlt(alt: PostReviewAltText) {
	emit('applyAlt', alt.fileIndex, alt.alt);
}
</script>

<style lang="scss" module>
.section {
	border-top: 1px solid var(--MI_THEME-divider);
	padding-top: 12px;
}

.heading {
	margin: 0 0 8px;
	font-size: 0.95em;
}

.list {
	margin: 0;
	padding-left: 1.4em;
}

.text {
	margin: 0 0 8px;
	white-space: pre-wrap;
}

.cwSuggestion {
	margin: 0 0 8px;
	padding: 8px;
	border-radius: var(--MI-radius);
	background: var(--MI_THEME-infoBg);
	white-space: pre-wrap;
}

.altItem {
	display: flex;
	gap: 12px;
	margin-bottom: 12px;
}

.thumbnail {
	width: 72px;
	height: 72px;
	flex-shrink: 0;
	border-radius: var(--MI-radius);
	overflow: clip;
}

.altBody {
	display: flex;
	flex-direction: column;
	align-items: flex-start;
	gap: 6px;
	min-width: 0;
}

.fileName {
	font-size: 0.85em;
	opacity: 0.8;
	overflow-wrap: anywhere;
}
</style>
