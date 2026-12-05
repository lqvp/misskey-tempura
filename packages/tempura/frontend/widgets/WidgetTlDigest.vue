<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkContainer
	:showHeader="widgetProps.showHeader"
	:naked="widgetProps.transparent"
	:thin="true"
	class="mkw-tlDigest"
>
	<template #icon>
		<span :class="$style.iconWrap">
			<i class="ti ti-sparkles" aria-hidden="true"></i>
			<span v-if="showPendingState" :class="$style.pendingDot" aria-hidden="true"></span>
		</span>
	</template>
	<template #header>{{ i18n.ts._widgets.tlDigest }}</template>
	<template #func="{ buttonStyleClass }">
		<button
			type="button"
			class="_button"
			:class="buttonStyleClass"
			:aria-label="i18n.ts.settings"
			:title="i18n.ts.settings"
			@click="configure()"
		>
			<i class="ti ti-settings" aria-hidden="true"></i>
		</button>
	</template>

	<div :class="$style.root" class="_selectable">
		<!-- 状態の変化だけを短く読み上げる (トピック全文は読み上げない) -->
		<div role="status" aria-live="polite" :class="$style.srOnly">{{ liveMessage }}</div>

		<!-- 1. generating -->
		<div v-if="digestGenerating" :class="$style.statusRow">
			<div :class="$style.generatingInfo">
				<MkLoading :em="true" :colored="true"/>
				<span>{{ i18n.ts._tlDigest.generating }}</span>
			</div>
			<button type="button" class="_button" :class="$style.subAction" @click="onCancel()">
				{{ i18n.ts.cancel }}
			</button>
		</div>

		<!-- 2. error -->
		<div v-else-if="digestError != null" :class="$style.errorBox">
			<div :class="$style.errorText" role="alert">
				<i class="ti ti-alert-triangle" aria-hidden="true"></i>
				<span>{{ digestError.message }}</span>
			</div>
			<div :class="$style.actionRow">
				<MkA v-if="digestError.isConfigError" to="/settings/tempura-settings" :class="$style.linkChip">
					{{ i18n.ts._tlDigest.openLlmSettings }}
				</MkA>
				<button type="button" class="_button" :class="$style.primaryAction" @click="onRetry()">
					{{ i18n.ts.retry }}
				</button>
				<button
					type="button"
					class="_button"
					:class="$style.iconAction"
					:aria-label="i18n.ts.close"
					:title="i18n.ts.close"
					@click="controller.clear()"
				>
					<i class="ti ti-x" aria-hidden="true"></i>
				</button>
			</div>
		</div>

		<!-- 3. result -->
		<div v-else-if="latestDigestResult != null" :class="$style.resultBox">
			<div v-if="latestDigestResult.noteCount === 0" :class="$style.emptyTopics">
				{{ latestDigestResult.scanTruncated ? i18n.ts._tlDigest.noNotesInScannedRange : i18n.ts._tlDigest.noNotesToSummarize }}
			</div>
			<div v-else-if="latestDigestResult.topics.length > 0" :class="$style.topicList">
				<div v-for="(topic, idx) in latestDigestResult.topics" :key="idx" :class="$style.topicCard">
					<div :class="$style.topicTitle">{{ topic.title }}</div>
					<div v-if="topic.summary" :class="$style.topicSummary">{{ topic.summary }}</div>
					<div v-if="topic.refs.length > 0" :class="$style.refList">
						<template v-for="group in visibleRefGroups(idx)" :key="group.username">
							<MkA
								v-if="group.refs.length === 1"
								:to="`/notes/${group.refs[0].noteId}`"
								:class="$style.refChip"
							>
								<i class="ti ti-note" aria-hidden="true"></i>
								<span>{{ group.username }}</span>
							</MkA>
							<button
								v-else
								type="button"
								class="_button"
								:class="$style.refChip"
								@click="openUserNotes($event, group)"
							>
								<i class="ti ti-notes" aria-hidden="true"></i>
								<span>{{ group.username }}</span>
								<span :class="$style.refCount">×{{ group.refs.length }}</span>
							</button>
						</template>
						<button
							v-if="hasRefGroupOverflow(idx)"
							type="button"
							class="_button"
							:class="$style.refMore"
							@click="toggleRefs(idx)"
						>
							{{ isRefsExpanded(idx) ? i18n.ts.showLess : i18n.tsx._tlDigest.showMoreRefUsers({ count: hiddenRefGroupCount(idx) }) }}
						</button>
					</div>
				</div>
			</div>
			<div v-else-if="latestDigestResult.fallbackText" :class="$style.fallbackBox">
				{{ latestDigestResult.fallbackText }}
			</div>
			<div v-else :class="$style.emptyTopics">
				{{ i18n.ts._tlDigest.noTopics }}
			</div>

			<div :class="$style.resultFooter">
				<div v-if="latestDigestResult.noteCount > 0" :class="$style.footerMeta">
					{{ (latestDigestResult.scanTruncated ? i18n.tsx._tlDigest.resultFooterTruncated : i18n.tsx._tlDigest.resultFooter)({
						count: latestDigestResult.noteCount,
						time: formatTime(latestDigestResult.generatedAt),
					}) }}
				</div>
				<div :class="$style.actionRow">
					<button type="button" class="_button" :class="$style.subAction" @click="onRetry()">
						<i class="ti ti-refresh" aria-hidden="true"></i>
						<span>{{ i18n.ts._tlDigest.regenerate }}</span>
					</button>
					<button type="button" class="_button" :class="$style.subAction" @click="controller.clear()">
						{{ i18n.ts.close }}
					</button>
				</div>
			</div>
		</div>

		<!-- 4. pending (counting / count failed / ready) -->
		<div v-else-if="pendingView != null" :class="$style.statusRow">
			<div :class="$style.pendingText">
				<MkLoading v-if="pendingView === 'counting'" :em="true" :colored="false"/>
				<span v-else-if="!widgetProps.showHeader" :class="$style.inlineDot" aria-hidden="true"></span>
				<span :class="pendingView === 'counting' ? $style.countingText : undefined">{{ pendingSummaryText }}</span>
			</div>
			<div :class="$style.actionRow">
				<button
					v-if="pendingView === 'error'"
					type="button"
					class="_button"
					:class="$style.subAction"
					@click="refreshPending()"
				>
					{{ i18n.ts.retry }}
				</button>
				<button
					v-if="pendingView !== 'counting'"
					type="button"
					class="_button _buttonPrimary"
					:class="$style.primaryBtn"
					@click="onSummarizePending()"
				>
					{{ i18n.ts._tlDigest.summarizeAction }}
				</button>
				<button
					type="button"
					class="_button"
					:class="$style.iconAction"
					:aria-label="i18n.ts.close"
					:title="i18n.ts.close"
					@click="onDismissPending()"
				>
					<i class="ti ti-x" aria-hidden="true"></i>
				</button>
			</div>
		</div>

		<!-- 5. idle -->
		<div v-else :class="$style.statusRow">
			<span :class="$style.idleText">{{ i18n.ts._tlDigest.idleMessage }}</span>
			<button type="button" class="_button" :class="$style.subAction" @click="onSummarizeRecent()">
				{{ i18n.ts._tlDigest.summarizeRecent }}
			</button>
		</div>
	</div>
</MkContainer>
</template>

<script lang="ts" setup>
import { computed, inject, ref, watch } from 'vue';
import { useWidgetPropsManager } from '@/widgets/widget.js';
import { widgetPreviewContext } from '@tempura/frontend/widgets/widget-preview.js';
import type { WidgetComponentEmits, WidgetComponentExpose, WidgetComponentProps } from '@/widgets/widget.js';
import type { FormWithDefault, GetFormResultType } from '@/utility/form.js';
import type { TlDigestTopicRef } from '@tempura/frontend/utility/tempura-script/tl-digest/types.js';
import MkContainer from '@/components/MkContainer.vue';
import MkLoading from '@/components/global/MkLoading.vue';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import { useTlDigestWidget } from '@tempura/frontend/utility/tempura-script/tl-digest/useTlDigestWidget.js';

const name = 'tlDigest';

const widgetPropsDef = {
	showHeader: {
		type: 'boolean' as const,
		label: i18n.ts._widgetOptions.showHeader,
		default: true,
	},
	transparent: {
		type: 'boolean' as const,
		label: i18n.ts._widgetOptions.transparent,
		default: false,
	},
	absenceThreshold: {
		type: 'radio' as const,
		label: i18n.ts._tlDigest._widgetOptions.absenceThreshold,
		default: '60' as const,
		options: [
			{ value: '30' as const, label: i18n.ts._tlDigest._widgetOptions.threshold30m },
			{ value: '60' as const, label: i18n.ts._tlDigest._widgetOptions.threshold1h },
			{ value: '180' as const, label: i18n.ts._tlDigest._widgetOptions.threshold3h },
			{ value: '360' as const, label: i18n.ts._tlDigest._widgetOptions.threshold6h },
		],
	},
	maxNotes: {
		type: 'radio' as const,
		label: i18n.ts._tlDigest._widgetOptions.maxNotes,
		default: '100' as const,
		options: [
			{ value: '50' as const, label: i18n.tsx._tlDigest._widgetOptions.notesCount({ count: 50 }) },
			{ value: '100' as const, label: i18n.tsx._tlDigest._widgetOptions.notesCount({ count: 100 }) },
			{ value: '200' as const, label: i18n.tsx._tlDigest._widgetOptions.notesCount({ count: 200 }) },
		],
	},
	includeRenotes: {
		type: 'boolean' as const,
		label: i18n.ts._tlDigest._widgetOptions.includeRenotes,
		default: true,
	},
	autoGenerate: {
		type: 'boolean' as const,
		label: i18n.ts._tlDigest._widgetOptions.autoGenerate,
		description: i18n.ts._tlDigest._widgetOptions.autoGenerateDescription,
		default: false,
	},
} satisfies FormWithDefault;

type WidgetProps = GetFormResultType<typeof widgetPropsDef>;

const props = defineProps<WidgetComponentProps<WidgetProps>>();
const emit = defineEmits<WidgetComponentEmits<WidgetProps>>();

const { widgetProps, configure } = useWidgetPropsManager(name, widgetPropsDef, props, emit);

// 設定ダイアログのプレビューは未保存の設定で描画されるため、LLM への送信とお知らせの消化を行わない
const isPreview = inject(widgetPreviewContext, undefined) != null;
const {
	controller,
	latestDigestResult,
	digestGenerating,
	digestError,
	pendingView,
	showPendingState,
	pendingSummaryText,
	liveMessage,
	formatTime,
	refreshPending,
	onSummarizePending,
	onDismissPending,
	onSummarizeRecent,
	onRetry,
	onCancel,
} = useTlDigestWidget({
	widgetId: props.widget?.id ?? null,
	isPreview,
	widgetProps,
});

interface RefGroup {
	username: string;
	refs: TlDigestTopicRef[];
}

const REF_GROUPS_COLLAPSED_COUNT = 3;

function groupRefsByUser(refs: TlDigestTopicRef[]): RefGroup[] {
	const map = new Map<string, RefGroup>();
	for (const refItem of refs) {
		const group = map.get(refItem.username);
		if (group != null) {
			group.refs.push(refItem);
		} else {
			map.set(refItem.username, { username: refItem.username, refs: [refItem] });
		}
	}
	return [...map.values()];
}

// ref チップは同一ユーザーで集約して表示する (連投で縦に伸びるのを防ぐ)
const refGroupsByTopic = computed<RefGroup[][]>(() => {
	const result = latestDigestResult.value;
	if (result == null) return [];
	return result.topics.map(topic => groupRefsByUser(topic.refs));
});

const expandedRefTopics = ref(new Set<number>());

watch(latestDigestResult, () => {
	expandedRefTopics.value = new Set();
});

function visibleRefGroups(topicIndex: number): RefGroup[] {
	const groups = refGroupsByTopic.value[topicIndex] ?? [];
	if (expandedRefTopics.value.has(topicIndex)) return groups;
	return groups.slice(0, REF_GROUPS_COLLAPSED_COUNT);
}

function hiddenRefGroupCount(topicIndex: number): number {
	const groups = refGroupsByTopic.value[topicIndex] ?? [];
	if (expandedRefTopics.value.has(topicIndex)) return 0;
	return Math.max(0, groups.length - REF_GROUPS_COLLAPSED_COUNT);
}

function isRefsExpanded(topicIndex: number): boolean {
	return expandedRefTopics.value.has(topicIndex);
}

function hasRefGroupOverflow(topicIndex: number): boolean {
	const groups = refGroupsByTopic.value[topicIndex] ?? [];
	return groups.length > REF_GROUPS_COLLAPSED_COUNT;
}

// 展開・折りたたみは同じボタン要素のままラベルだけ切り替える。
// ボタンを差し替えるとフォーカスが失われるため (キーボード操作で操作位置が飛ばないようにする)
function toggleRefs(topicIndex: number): void {
	const next = new Set(expandedRefTopics.value);
	if (next.has(topicIndex)) {
		next.delete(topicIndex);
	} else {
		next.add(topicIndex);
	}
	expandedRefTopics.value = next;
}

function openUserNotes(ev: MouseEvent, group: RefGroup): void {
	os.popupMenu(group.refs.map((refItem, i) => ({
		type: 'link' as const,
		text: i18n.tsx._tlDigest.refNoteNth({ n: i + 1 }),
		icon: 'ti ti-note',
		to: `/notes/${refItem.noteId}`,
	})), ev.currentTarget as HTMLElement);
}

defineExpose<WidgetComponentExpose>({
	name,
	configure,
	id: props.widget ? props.widget.id : null,
});
</script>

<style lang="scss" module>
.root {
	position: relative;
	padding: 10px 12px;
	font-size: 0.9em;
}

.srOnly {
	position: absolute;
	width: 1px;
	height: 1px;
	margin: -1px;
	padding: 0;
	overflow: hidden;
	clip: rect(0, 0, 0, 0);
	white-space: nowrap;
	border: 0;
}

.iconWrap {
	position: relative;
	display: inline-flex;
	align-items: center;
}

.pendingDot {
	position: absolute;
	top: -2px;
	right: -4px;
	width: 7px;
	height: 7px;
	border-radius: 999px;
	background: var(--MI_THEME-accent);
}

.inlineDot {
	display: inline-block;
	width: 7px;
	height: 7px;
	border-radius: 999px;
	background: var(--MI_THEME-accent);
	margin-right: 6px;
	flex-shrink: 0;
}

.statusRow {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 6px 8px;
	min-height: 26px;
}

.generatingInfo {
	display: flex;
	align-items: center;
	gap: 8px;
	color: var(--MI_THEME-fg);
	font-size: 0.92em;
}

.idleText {
	color: color(from var(--MI_THEME-fg) srgb r g b / 0.7);
	font-size: 0.92em;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.pendingText {
	display: flex;
	align-items: center;
	font-weight: 600;
	color: var(--MI_THEME-fg);
	font-size: 0.92em;
	min-width: 0;
}

.countingText {
	margin-left: 6px;
	font-weight: normal;
	color: color(from var(--MI_THEME-fg) srgb r g b / 0.7);
}

.actionRow {
	display: flex;
	align-items: center;
	gap: 6px;
	flex-shrink: 0;
}

.primaryBtn {
	padding: 4px 10px;
	border-radius: 999px;
	font-size: 0.85em;
	font-weight: 600;
	line-height: 1.4;
}

.primaryAction,
.subAction,
.linkChip {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	padding: 4px 9px;
	border-radius: 999px;
	font-size: 0.85em;
	line-height: 1.4;
	background: var(--MI_THEME-buttonBg);
	color: var(--MI_THEME-fg);
	text-decoration: none;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.primaryAction {
	color: var(--MI_THEME-accent);
	font-weight: 600;
}

.iconAction {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 24px;
	height: 24px;
	border-radius: 999px;
	color: color(from var(--MI_THEME-fg) srgb r g b / 0.7);

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
		color: var(--MI_THEME-fg);
	}
}

.errorBox {
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.errorText {
	display: flex;
	align-items: flex-start;
	gap: 6px;
	color: var(--MI_THEME-warn);
	font-size: 0.9em;
	line-height: 1.4;
}

.resultBox {
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.topicList {
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.topicCard {
	padding: 8px 10px;
	border-radius: var(--MI-radius);
	background: color(from var(--MI_THEME-fg) srgb r g b / 0.04);
	display: flex;
	flex-direction: column;
	gap: 4px;
}

.topicTitle {
	font-weight: 700;
	font-size: 0.95em;
	color: var(--MI_THEME-fgHighlighted);
	line-height: 1.35;
}

.topicSummary {
	font-size: 0.88em;
	color: var(--MI_THEME-fg);
	line-height: 1.45;
	white-space: pre-wrap;
}

.refList {
	display: flex;
	flex-wrap: wrap;
	gap: 4px;
	padding-top: 2px;
}

.refChip {
	display: inline-flex;
	align-items: center;
	gap: 3px;
	padding: 2px 7px;
	border-radius: 999px;
	font-size: 0.78em;
	background: var(--MI_THEME-accentedBg);
	color: var(--MI_THEME-accent);
	text-decoration: none;
	max-width: 100%;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;

	&:hover {
		text-decoration: underline;
	}
}

button.refChip {
	cursor: pointer;
	font-family: inherit;
}

.refCount {
	font-weight: 700;
	opacity: 0.85;
}

.refMore {
	padding: 2px 7px;
	border-radius: 999px;
	font-size: 0.78em;
	color: color(from var(--MI_THEME-fg) srgb r g b / 0.65);

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
		color: var(--MI_THEME-fg);
	}
}

.fallbackBox {
	padding: 8px 10px;
	border-radius: var(--MI-radius);
	background: color(from var(--MI_THEME-fg) srgb r g b / 0.04);
	font-size: 0.88em;
	line-height: 1.5;
	white-space: pre-wrap;
}

.emptyTopics {
	color: color(from var(--MI_THEME-fg) srgb r g b / 0.7);
	font-size: 0.88em;
	padding: 4px 0;
}

.resultFooter {
	display: flex;
	flex-direction: column;
	gap: 6px;
	padding-top: 6px;
	border-top: 1px solid var(--MI_THEME-divider);
}

.footerMeta {
	font-size: 0.78em;
	color: color(from var(--MI_THEME-fg) srgb r g b / 0.65);
	line-height: 1.35;
}
</style>
