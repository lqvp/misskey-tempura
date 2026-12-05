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
	<template #header>{{ i18n.ts._llm.notificationDigest }}</template>
	<div class="_spacer" style="--MI_SPACER-min: 16px; --MI_SPACER-max: 24px;">
		<div v-if="digest.topics.length > 0" class="_gaps">
			<section v-for="topic in digest.topics" :key="topic.title" :class="$style.topic">
				<h3 :class="$style.title">{{ topic.title }}</h3>
				<p :class="$style.summary">{{ topic.summary }}</p>
				<div v-if="topic.refs.length > 0" :class="$style.refs">
					<MkA v-for="ref in topic.refs" :key="ref.seqId" :class="$style.ref" :to="`/notes/${ref.noteId}`">
						{{ ref.username }}
					</MkA>
				</div>
			</section>
		</div>
		<MkInfo v-else-if="digest.fallbackText" :class="$style.fallback">{{ digest.fallbackText }}</MkInfo>
		<MkInfo v-else>{{ i18n.ts._llm.notificationDigestEmpty }}</MkInfo>
	</div>
</MkModalWindow>
</template>

<script lang="ts" setup>
import { useTemplateRef } from 'vue';
import MkModalWindow from '@/components/MkModalWindow.vue';
import MkInfo from '@/components/MkInfo.vue';
import { i18n } from '@/i18n.js';
import type { ParsedTlDigest } from '@tempura/frontend/utility/tempura-script/tl-digest/types.js';

defineProps<{
	digest: ParsedTlDigest & { count: number };
}>();

const emit = defineEmits<{
	(ev: 'closed'): void;
}>();

const dialog = useTemplateRef('dialog');
</script>

<style lang="scss" module>
.topic {
	border-top: 1px solid var(--MI_THEME-divider);
	padding-top: 12px;

	&:first-child {
		border-top: 0;
		padding-top: 0;
	}
}

.title {
	margin: 0 0 6px;
	font-size: 1em;
}

.summary {
	margin: 0;
	white-space: pre-wrap;
}

.refs {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
	margin-top: 8px;
}

.ref {
	padding: 4px 8px;
	border-radius: 999px;
	background: var(--MI_THEME-buttonBg);
	font-size: 0.85em;
}

.fallback {
	white-space: pre-wrap;
}
</style>
