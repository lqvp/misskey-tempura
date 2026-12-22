<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<component :is="prefer.s.enablePullToRefresh ? MkPullToRefresh : 'div'" :refresher="() => reloadTimeline()">
	<MkLoading v-if="paginator.fetching.value"/>

	<MkError v-else-if="paginator.error.value" @retry="paginator.init()"/>

	<div v-else-if="paginator.items.value.length === 0" key="_empty_">
		<slot name="empty"><MkResult type="empty" :text="i18n.ts.noNotes"/></slot>
	</div>

	<div v-else ref="rootEl">
		<div v-if="paginator.queuedAheadItemsCount.value > 0" :class="$style.new">
			<div :class="$style.newBg1"></div>
			<div :class="$style.newBg2"></div>
			<button class="_button" :class="$style.newButton" @click="releaseQueue()"><i class="ti ti-circle-arrow-up"></i> {{ i18n.ts.newNote }}</button>
		</div>
		<component
			:is="prefer.s.animation ? TransitionGroup : 'div'"
			:class="$style.notes"
			:enterActiveClass="$style.transition_x_enterActive"
			:leaveActiveClass="$style.transition_x_leaveActive"
			:enterFromClass="$style.transition_x_enterFrom"
			:leaveToClass="$style.transition_x_leaveTo"
			:moveClass="$style.transition_x_move"
			tag="div"
		>
			<template v-for="(note, i) in paginator.items.value" :key="note.id">
				<div v-if="i > 0 && isSeparatorNeeded(paginator.items.value[i -1].createdAt, note.createdAt)" v-appear="aiTlFilterAppearHandler(note)" :data-scroll-anchor="note.id">
					<div :class="$style.date">
						<span><i class="ti ti-chevron-up"></i> {{ getSeparatorInfo(paginator.items.value[i -1].createdAt, note.createdAt)?.prevText }}</span>
						<span style="height: 1em; width: 1px; background: var(--MI_THEME-divider);"></span>
						<span>{{ getSeparatorInfo(paginator.items.value[i -1].createdAt, note.createdAt)?.nextText }} <i class="ti ti-chevron-down"></i></span>
					</div>
					<MkAntennaMatchReason v-if="props.src === 'antenna' && antennaMatchInfo[note.id]" v-bind="antennaMatchInfo[note.id]" :regexMode="antennaKeywordMode === 'regex'"/>
					<MkNote :class="$style.note" :note="note" :withHardMute="true"/>
				</div>
				<div v-else-if="note._shouldInsertAd_" v-appear="aiTlFilterAppearHandler(note)" :data-scroll-anchor="note.id">
					<MkAntennaMatchReason v-if="props.src === 'antenna' && antennaMatchInfo[note.id]" v-bind="antennaMatchInfo[note.id]" :regexMode="antennaKeywordMode === 'regex'"/>
					<MkNote :class="$style.note" :note="note" :withHardMute="true"/>
					<div :class="$style.ad">
						<MkAd :preferForms="['horizontal', 'horizontal-big']"/>
					</div>
				</div>
				<div v-else v-appear="aiTlFilterAppearHandler(note)" :data-scroll-anchor="note.id">
					<MkAntennaMatchReason v-if="props.src === 'antenna' && antennaMatchInfo[note.id]" v-bind="antennaMatchInfo[note.id]" :regexMode="antennaKeywordMode === 'regex'"/>
					<MkNote :class="$style.note" :note="note" :withHardMute="true"/>
				</div>
			</template>
		</component>
		<button v-show="paginator.canFetchOlder.value" key="_more_" v-appear="prefer.s.enableInfiniteScroll ? paginator.fetchOlder : null" :disabled="paginator.fetchingOlder.value" class="_button" :class="$style.more" @click="paginator.fetchOlder">
			<div v-if="!paginator.fetchingOlder.value">{{ i18n.ts.loadMore }}</div>
			<MkLoading v-else :inline="true"/>
		</button>
	</div>
</component>
</template>

<script lang="ts" setup>
import { computed, watch, onUnmounted, provide, inject, useTemplateRef, TransitionGroup, onMounted, shallowRef, ref, markRaw } from 'vue';
import type { Ref } from 'vue';
import * as Misskey from 'misskey-js';
import { useInterval } from '@@/js/use-interval.js';
import { useDocumentVisibility } from '@@/js/use-document-visibility.js';
import { getScrollContainer, scrollToTop } from '@@/js/scroll.js';
import { customTimelineFileFilter, customTimelineRenoteFilter, customTimelineReplyFilter } from '@/timelines.js';
import type { BasicTimelineType, CustomTimeline } from '@/timelines.js';
import type { SoundStore } from '@/preferences/def.js';
import type { IPaginator, MisskeyEntity } from '@/utility/paginator.js';
import MkPullToRefresh from '@/components/MkPullToRefresh.vue';
import { useStream } from '@/stream.js';
import * as sound from '@/utility/sound.js';
import { $i } from '@/i.js';
import { instance } from '@/instance.js';
import { prefer } from '@/preferences.js';
import { store } from '@/store.js';
import MkNote from '@/components/MkNote.vue';
import MkAntennaMatchReason from '@/components/MkAntennaMatchReason.vue';
import { misskeyApi } from '@/utility/misskey-api.js';
import MkButton from '@/components/MkButton.vue';
import { i18n } from '@/i18n.js';
import { DI } from '@/di.js';
import { globalEvents, useGlobalEvent } from '@/events.js';
import { isSeparatorNeeded, getSeparatorInfo } from '@/utility/timeline-date-separate.js';
import { Paginator, SECOND_FETCH_LIMIT } from '@/utility/paginator.js';
import { observeAiTlFilterNote } from '@/utility/tempura-script/ai-tl-filter/index.js';

const props = withDefaults(defineProps<{
	src: BasicTimelineType | 'mentions' | 'directs' | 'list' | 'antenna' | 'channel' | 'role' | 'custom';
	list?: string;
	antenna?: string;
	channel?: string;
	role?: string;
	customTimeline?: CustomTimeline;
	sound?: boolean;
	customSound?: SoundStore | null;
	withRenotes?: boolean;
	withReplies?: boolean;
	withSensitive?: boolean;
	onlyFiles?: boolean;
}>(), {
	withRenotes: true,
	withReplies: false,
	withSensitive: true,
	onlyFiles: false,
	sound: false,
	customSound: null,
});

provide('inTimeline', true);
provide('tl_withSensitive', computed(() => props.withSensitive));
provide(DI.inChannel, computed(() => props.src === 'channel' ? props.channel ?? null : null));

let paginator: IPaginator<Misskey.entities.Note>;

if (props.src === 'custom') {
	paginator = markRaw(new Paginator('notes/custom-timeline', {
		computedParams: computed(() => ({
			useHome: props.customTimeline?.useHome ?? false,
			useLocal: props.customTimeline?.useLocal ?? false,
			useSocial: props.customTimeline?.useSocial ?? false,
			useGlobal: props.customTimeline?.useGlobal ?? false,
			listIds: props.customTimeline?.listIds ?? [],
			relayIds: props.customTimeline?.relayIds ?? [],
			includeKeywords: props.customTimeline?.includeKeywords ?? [],
			excludeKeywords: props.customTimeline?.excludeKeywords ?? [],
			userIds: props.customTimeline?.userIds ?? [],
			renoteFilter: customTimelineRenoteFilter(props.customTimeline),
			replyFilter: customTimelineReplyFilter(props.customTimeline),
			fileFilter: customTimelineFileFilter(props.customTimeline),
			localOnlyFilter: props.customTimeline?.localOnlyFilter ?? 'all',
			cwFilter: props.customTimeline?.cwFilter ?? 'all',
			pollFilter: props.customTimeline?.pollFilter ?? 'all',
			quoteFilter: props.customTimeline?.quoteFilter ?? 'all',
			channelFilter: props.customTimeline?.channelFilter ?? 'all',
			visibilityFilter: props.customTimeline?.visibilityFilter ?? 'all',
		})),
		useShallowRef: true,
		useDateCursorWhenEmpty: true,
	}));
} else if (props.src === 'antenna') {
	paginator = markRaw(new Paginator('antennas/notes', {
		computedParams: computed(() => ({
			antennaId: props.antenna!,
		})),
		useShallowRef: true,
	}));
} else if (props.src === 'home') {
	paginator = markRaw(new Paginator('notes/timeline', {
		computedParams: computed(() => ({
			withRenotes: props.withRenotes,
			withFiles: props.onlyFiles ? true : undefined,
		})),
		useShallowRef: true,
	}));
} else if (props.src === 'local') {
	paginator = markRaw(new Paginator('notes/local-timeline', {
		computedParams: computed(() => ({
			withRenotes: props.withRenotes,
			withReplies: props.withReplies,
			withFiles: props.onlyFiles ? true : undefined,
		})),
		useShallowRef: true,
	}));
} else if (props.src === 'social') {
	paginator = markRaw(new Paginator('notes/hybrid-timeline', {
		computedParams: computed(() => ({
			withRenotes: props.withRenotes,
			withReplies: props.withReplies,
			withFiles: props.onlyFiles ? true : undefined,
		})),
		useShallowRef: true,
	}));
} else if (props.src === 'global') {
	paginator = markRaw(new Paginator('notes/global-timeline', {
		computedParams: computed(() => ({
			withRenotes: props.withRenotes,
			withFiles: props.onlyFiles ? true : undefined,
		})),
		useShallowRef: true,
	}));
} else if (props.src === 'mentions') {
	paginator = markRaw(new Paginator('notes/mentions', {
		useShallowRef: true,
	}));
} else if (props.src === 'directs') {
	paginator = markRaw(new Paginator('notes/mentions', {
		params: {
			visibility: 'specified',
		},
		useShallowRef: true,
	}));
} else if (props.src === 'list') {
	paginator = markRaw(new Paginator('notes/user-list-timeline', {
		computedParams: computed(() => ({
			withRenotes: props.withRenotes,
			withFiles: props.onlyFiles ? true : undefined,
			listId: props.list!,
		})),
		useShallowRef: true,
	}));
} else if (props.src === 'channel') {
	paginator = markRaw(new Paginator('channels/timeline', {
		computedParams: computed(() => ({
			channelId: props.channel!,
		})),
		useShallowRef: true,
	}));
} else if (props.src === 'role') {
	paginator = markRaw(new Paginator('roles/notes', {
		computedParams: computed(() => ({
			roleId: props.role!,
		})),
		useShallowRef: true,
		sinceIdResponseOrder: 'descending',
	}));
} else {
	throw new Error('Unrecognized timeline type: ' + props.src);
}

let paginatorReady = false;
let timelineDisposed = false;
let aiTlFilterScanTimer: number | null = null;

function aiTlFilterAppearHandler(note: Misskey.entities.Note): (() => void) | null {
	if (props.src !== 'home' || !prefer.r.aiTlFilterEnabled.value) return null;
	return () => observeAiTlFilterNote(note);
}

function isNoteInViewport(note: Misskey.entities.Note): boolean {
	const el = rootEl.value?.querySelector(`[data-scroll-anchor="${CSS.escape(note.id)}"]`);
	if (!(el instanceof HTMLElement)) return false;
	const rect = el.getBoundingClientRect();
	return rect.bottom >= 0 && rect.top <= window.innerHeight;
}

function scanVisibleAiTlFilterNotes(): void {
	if (props.src !== 'home') return;
	for (const note of paginator.items.value) {
		if (isNoteInViewport(note)) observeAiTlFilterNote(note);
	}
}

onMounted(() => {
	void paginator.init().then(() => {
		if (timelineDisposed) return;
		paginatorReady = true;
		if (streamDirty) void resyncAfterStreamGap();
	});

	if (paginator.computedParams) {
		watch(paginator.computedParams, () => {
			resetStreamSyncState();
			void reloadCurrentTimeline();
		}, { immediate: false, deep: true });
	}
});

function isTop() {
	if (scrollContainer == null) return true;
	if (rootEl.value == null) return true;
	const scrollTop = scrollContainer.scrollTop;
	const tlTop = rootEl.value.offsetTop - scrollContainer.offsetTop;
	return scrollTop <= tlTop;
}

let scrollContainer: HTMLElement | null = null;

function onScrollContainerScroll() {
	if (isTop()) {
		releaseQueue({ scroll: false });
	}
}

const rootEl = useTemplateRef('rootEl');
watch(rootEl, (el) => {
	if (el && scrollContainer == null) {
		scrollContainer = getScrollContainer(el);
		if (scrollContainer == null) return;
		scrollContainer.addEventListener('scroll', onScrollContainerScroll, { passive: true }); // ほんとはscrollendにしたいけどiosが非対応
	}
}, { immediate: true });

onUnmounted(() => {
	if (scrollContainer) {
		scrollContainer.removeEventListener('scroll', onScrollContainerScroll);
	}
});

const visibility = useDocumentVisibility();
let isPausingUpdate = visibility.value === 'hidden';
let visibilityReleaseFrame: number | null = null;

function cancelVisibilityRelease() {
	if (visibilityReleaseFrame == null) return;
	window.cancelAnimationFrame(visibilityReleaseFrame);
	visibilityReleaseFrame = null;
}

function scheduleVisibilityRelease() {
	cancelVisibilityRelease();
	visibilityReleaseFrame = window.requestAnimationFrame(() => {
		visibilityReleaseFrame = window.requestAnimationFrame(() => {
			visibilityReleaseFrame = null;
			void (async () => {
				if (timelineDisposed) return;
				if (streamDirty) await resyncAfterStreamGap();
				if (timelineDisposed || visibility.value !== 'visible') return;
				isPausingUpdate = false;
				scanVisibleAiTlFilterNotes();
				if (isTop()) {
					releaseQueue();
				}
			})();
		});
	});
}

watch(visibility, () => {
	if (visibility.value === 'hidden') {
		isPausingUpdate = true;
		cancelVisibilityRelease();
	} else { // 'visible'
		scheduleVisibilityRelease();
	}
}, { flush: 'sync' });

onUnmounted(() => {
	cancelVisibilityRelease();
});

let adInsertionCounter = 0;

const MIN_POLLING_INTERVAL = 1000 * 10;
const POLLING_INTERVAL =
	prefer.s.pollingInterval === 1 ? MIN_POLLING_INTERVAL * 1.5 * 1.5 :
	prefer.s.pollingInterval === 2 ? MIN_POLLING_INTERVAL * 1.5 :
	prefer.s.pollingInterval === 3 ? MIN_POLLING_INTERVAL :
	MIN_POLLING_INTERVAL;

if (!store.s.realtimeMode) {
	async function fetchNewerKeepingView(): Promise<void> {
		await paginator.fetchNewer({ toQueue: true });
		if (timelineDisposed) return;
		// 取得中にスクロール位置が変わっている可能性があるため、応答反映時に現在位置で判断する
		if (isTop() && !isPausingUpdate) {
			releaseQueue({ scroll: false });
		}
	}

	// TODO: 先頭のノートの作成日時が1日以上前であれば流速が遅いTLと見做してインターバルを通常より延ばす
	useInterval(async () => {
		await fetchNewerKeepingView();
	}, POLLING_INTERVAL, {
		immediate: false,
		afterMounted: true,
	});

	useGlobalEvent('notePosted', (note) => {
		void fetchNewerKeepingView();
	});
}

useGlobalEvent('noteDeleted', (noteId) => {
	paginator.removeItem(noteId);
	streamDirtyNotes = streamDirtyNotes.filter(note => note.id !== noteId);
	if (streamDirty) streamGapDeletedNoteIds.add(noteId);
});

useGlobalEvent('noteRemovedFromAntenna', (antennaId, noteId) => {
	if (props.src === 'antenna' && props.antenna === antennaId) {
		paginator.removeItem(noteId);
	}
});

let skipTrimOnNextQueueRelease = false;

function releaseQueue(options: { scroll?: boolean; trim?: boolean } = {}) {
	const scroll = options.scroll ?? true;
	const isResyncMerge = skipTrimOnNextQueueRelease;
	const trim = isResyncMerge ? false : (options.trim ?? true);
	skipTrimOnNextQueueRelease = false;
	if (paginator.queuedAheadItemsDropped.value) {
		void paginator.reload().then(() => {
			if (!timelineDisposed && scroll && rootEl.value) scrollToTop(rootEl.value);
		});
		return;
	}
	paginator.releaseQueue({ trim });
	if (isResyncMerge) paginator.sortItemsNewestFirst();
	if (scroll) scrollToTop(rootEl.value!);
}

function customTimelineNoteText(note: Misskey.entities.Note): string {
	return [note.text, note.cw, note.renote?.text, note.renote?.cw].filter((x): x is string => x != null).join('\n').toLowerCase();
}

function matchesCustomTimeline(note: Misskey.entities.Note): boolean {
	if (props.src !== 'custom' || props.customTimeline == null) return true;
	const text = customTimelineNoteText(note);
	const includes = props.customTimeline.includeKeywords.map(x => x.trim().toLowerCase()).filter(x => x !== '');
	const excludes = props.customTimeline.excludeKeywords.map(x => x.trim().toLowerCase()).filter(x => x !== '');
	if (includes.length > 0 && !includes.some(x => text.includes(x))) return false;
	if (excludes.some(x => text.includes(x))) return false;
	const userIds = props.customTimeline.userIds ?? [];
	if (userIds.length > 0 && !userIds.includes(note.userId)) return false;
	const contentSensitiveFiltering = includes.length > 0 || excludes.length > 0 ||
		customTimelineRenoteFilter(props.customTimeline) !== 'all' ||
		customTimelineFileFilter(props.customTimeline) !== 'all' ||
		(props.customTimeline.cwFilter ?? 'all') !== 'all' ||
		(props.customTimeline.pollFilter ?? 'all') !== 'all' ||
		(props.customTimeline.quoteFilter ?? 'all') !== 'all';
	if (note.isHidden && contentSensitiveFiltering) return false;
	const hasFiles = note.fileIds != null && note.fileIds.length > 0;
	const isPureRenote = Misskey.note.isPureRenote(note);
	const renoteFilter = customTimelineRenoteFilter(props.customTimeline);
	if (renoteFilter === 'exclude' && isPureRenote) return false;
	if (renoteFilter === 'only' && !isPureRenote) return false;
	const replyFilter = customTimelineReplyFilter(props.customTimeline);
	const isReplyToOther = note.replyId != null && note.reply?.userId !== note.userId;
	if (replyFilter === 'exclude' && isReplyToOther) return false;
	if (replyFilter === 'only' && note.replyId == null) return false;
	const fileFilter = customTimelineFileFilter(props.customTimeline);
	if (fileFilter === 'exclude' && hasFiles) return false;
	if (fileFilter === 'only' && !hasFiles) return false;
	const matchTriState = (value: 'all' | 'exclude' | 'only' | undefined, target: boolean) => !(value === 'exclude' && target) && !(value === 'only' && !target);
	if (!matchTriState(props.customTimeline.localOnlyFilter, note.localOnly === true)) return false;
	if (!matchTriState(props.customTimeline.cwFilter, note.cw != null)) return false;
	if (!matchTriState(props.customTimeline.pollFilter, note.poll != null)) return false;
	if (!matchTriState(props.customTimeline.channelFilter, note.channelId != null)) return false;
	const isQuote = note.renoteId != null && !isPureRenote;
	if (!matchTriState(props.customTimeline.quoteFilter, isQuote)) return false;
	const visibilityFilter = props.customTimeline.visibilityFilter ?? 'all';
	if (visibilityFilter === 'public_non_ltl' && note.dontShowOnLtl !== true) return false;
	if (visibilityFilter === 'public' && (note.visibility !== 'public' || note.dontShowOnLtl === true)) return false;
	if (!['all', 'public', 'public_non_ltl'].includes(visibilityFilter) && note.visibility !== visibilityFilter) return false;
	return true;
}

function insertNote(note: Misskey.entities.Note & MisskeyEntity, forceQueue = false) {
	if (props.src === 'custom' && paginator.getRetainedIds().has(note.id)) return;
	if (!matchesCustomTimeline(note)) return;
	adInsertionCounter++;

	if (instance.notesPerOneAd > 0 && adInsertionCounter % instance.notesPerOneAd === 0) {
		note._shouldInsertAd_ = true;
	}

	if (!forceQueue && isTop() && !isPausingUpdate) {
		paginator.prepend(note);
	} else {
		paginator.enqueue(note);
		if (props.src === 'antenna') pruneAntennaMatchInfo();
	}

	if (props.sound) {
		if (props.customSound) {
			sound.playMisskeySfxFile(props.customSound);
		} else {
			sound.playMisskeySfx($i && (note.userId === $i.id) ? 'noteMy' : 'note');
		}
	}
}

function prepend(note: Misskey.entities.Note & MisskeyEntity) {
	if (streamDirty) {
		if (streamDirtyNotes.some(x => x.id === note.id)) return;
		if (streamDirtyNotes.length >= MAX_STREAM_DIRTY_NOTES) {
			streamDirtyNotesDropped = true;
			return;
		}
		streamDirtyNotes.push(note);
		return;
	}
	insertNote(note);
}

type AntennaMatchInfo = { matchedKeywords: string[][]; matchedExcludeKeywords: string[][] };
const antennaMatchInfo = shallowRef<Record<string, AntennaMatchInfo>>({});

function pruneAntennaMatchInfo() {
	const retainedIds = paginator.getRetainedIds();
	const expired = Object.keys(antennaMatchInfo.value).filter(id => !retainedIds.has(id));
	if (expired.length === 0) return;
	const next = { ...antennaMatchInfo.value };
	for (const id of expired) delete next[id];
	antennaMatchInfo.value = next;
}

// マッチ理由の表示をモードに合わせるため、アンテナのマッチ方式だけ別に持つ。
// アンテナページ/デッキのカラムは取得済みのアンテナを provide しているので、それを優先して余計なリクエストを避ける
const currentAntenna = inject<Ref<Misskey.entities.Antenna | null> | null>('currentAntenna', null);
const antennaKeywordMode = ref<'literal' | 'regex'>('literal');
if (props.src === 'antenna') {
	// デッキのカラムではインスタンスが再利用されるので、アンテナが変わったら取り直す。
	// watch の中で watch を作ると、setup 外で実行された分がコンポーネントのスコープに
	// 紐づかず停止されないため、監視対象を1つの watch にまとめる
	watch(
		[() => props.antenna, () => currentAntenna?.value ?? null],
		([antennaId, provided]) => {
			if (currentAntenna != null) {
				// provide されたアンテナが切り替わったら、その値をそのまま使う
				antennaKeywordMode.value = provided != null && provided.id === antennaId ? provided.keywordMode : 'literal';
				return;
			}
			antennaKeywordMode.value = 'literal';
			if (antennaId == null) return;
			misskeyApi('antennas/show', { antennaId }).then(antenna => {
				// 取得中にアンテナが切り替わっていたら捨てる
				if (antennaId !== props.antenna) return;
				antennaKeywordMode.value = antenna.keywordMode;
			}).catch(() => {
				// 取得できなくてもTL表示は継続する (既定のliteral表示のまま)
			});
		},
		{ immediate: true },
	);
}

if (props.src === 'antenna') {
	// 表示中のノートのマッチ理由を現在の条件で再計算して取得する(受信当時の理由の復元ではない)
	// デッキのカラムではインスタンスが再利用されるため、アンテナが変わったらキャッシュを破棄する
	watch(() => props.antenna, () => {
		antennaMatchInfo.value = {};
	});

	watch(() => paginator.items.value.map(note => note.id), async (ids) => {
		pruneAntennaMatchInfo();
		const antennaId = props.antenna;
		const missing = ids.filter(id => !(id in antennaMatchInfo.value)).slice(0, 100); // antennas/match-info の noteIds 上限
		if (missing.length === 0 || antennaId == null) return;
		try {
			const res = await misskeyApi('antennas/match-info', { antennaId, noteIds: missing });
			if (antennaId !== props.antenna) return; // アンテナ切り替え後に届いた古い応答は捨てる
			const retainedIds = paginator.getRetainedIds();
			const next = { ...antennaMatchInfo.value };
			for (const x of res) {
				if (!retainedIds.has(x.noteId) || x.noteId in next) continue;
				next[x.noteId] = { matchedKeywords: x.matchedKeywords, matchedExcludeKeywords: x.matchedExcludeKeywords };
			}
			antennaMatchInfo.value = next;
		} catch {
			// マッチ理由の取得に失敗してもTL表示自体は継続する
		}
	}, { immediate: true });
}

const stream = store.s.realtimeMode ? useStream() : null;
const MAX_STREAM_CATCH_UP_FETCHES = 10;
const MAX_STREAM_DIRTY_NOTES = 100;
const STREAM_RESYNC_RETRY_DELAYS = [1000, 3000, 10000];
let streamDirty = stream?.state === 'reconnecting';
let streamDirtyNotes: (Misskey.entities.Note & MisskeyEntity)[] = [];
let streamDirtyNotesDropped = false;
let streamResyncPromise: Promise<void> | null = null;
let streamResyncRetryTimer: number | null = null;
let streamResyncFailureCount = 0;
let streamDirtyGeneration = 0;
let streamGapPreviousItems: (Misskey.entities.Note & MisskeyEntity)[] = [];
let streamGapDeletedNoteIds = new Set<string>();
let streamGapSnapshotMerged = false;

function onStreamDisconnected() {
	if (timelineDisposed) return;
	streamGapPreviousItems = [...paginator.items.value];
	streamGapDeletedNoteIds.clear();
	streamGapSnapshotMerged = false;
	streamDirty = true;
	streamDirtyGeneration++;
}

function flushStreamDirtyNotes() {
	const notes = streamDirtyNotes;
	streamDirtyNotes = [];
	streamDirtyNotesDropped = false;
	if (notes.length > 0) skipTrimOnNextQueueRelease = true;
	for (const note of notes) {
		insertNote(note, true);
	}
	if (isTop() && !isPausingUpdate) {
		releaseQueue();
	}
}

function clearStreamResyncRetry() {
	if (streamResyncRetryTimer == null) return;
	window.clearTimeout(streamResyncRetryTimer);
	streamResyncRetryTimer = null;
}

function scheduleStreamResyncRetry() {
	if (streamResyncRetryTimer != null) return;
	const delay = STREAM_RESYNC_RETRY_DELAYS[Math.min(streamResyncFailureCount - 1, STREAM_RESYNC_RETRY_DELAYS.length - 1)];
	streamResyncRetryTimer = window.setTimeout(() => {
		streamResyncRetryTimer = null;
		if (!timelineDisposed && streamDirty && stream?.state === 'connected') void resyncAfterStreamGap();
	}, delay);
}

function clearStreamGapSnapshot() {
	streamGapPreviousItems = [];
	streamGapDeletedNoteIds.clear();
	streamGapSnapshotMerged = false;
}

function resetStreamSyncState() {
	clearStreamGapSnapshot();
	streamDirty = streamDirty || stream?.state === 'reconnecting';
	streamDirtyGeneration++;
	streamDirtyNotes = [];
	streamDirtyNotesDropped = false;
	streamResyncFailureCount = 0;
	skipTrimOnNextQueueRelease = false;
	clearStreamResyncRetry();
}

function reloadCurrentTimeline(): Promise<void> {
	paginatorReady = false;
	return paginator.reload().then(() => {
		if (timelineDisposed) return;
		paginatorReady = true;
		if (streamDirty) void resyncAfterStreamGap();
	});
}

function finishStreamResync(generation: number) {
	if (timelineDisposed || generation !== streamDirtyGeneration) return;
	clearStreamGapSnapshot();
	streamDirty = false;
	streamResyncFailureCount = 0;
	clearStreamResyncRetry();
	flushStreamDirtyNotes();
}

function failStreamResync(generation: number) {
	if (timelineDisposed || generation !== streamDirtyGeneration || !streamDirty) return;
	streamResyncFailureCount++;
	scheduleStreamResyncRetry();
}

function getOldestItemId(items: { id: string }[]): string | null {
	return items.length === 0 ? null : items.map(item => item.id).sort().at(0)!;
}

async function fetchReloadedHistoryCoverage(previousOldestId: string, generation: number): Promise<boolean> {
	for (let i = 0; i < MAX_STREAM_CATCH_UP_FETCHES; i++) {
		const oldestFetchedId = getOldestItemId(paginator.items.value);
		if (oldestFetchedId == null || oldestFetchedId <= previousOldestId) return true;
		const fetchedCount = paginator.items.value.length;
		await paginator.fetchOlder();
		if (timelineDisposed || generation !== streamDirtyGeneration) return false;
		if (paginator.fetchOlderFailed.value || paginator.items.value.length === fetchedCount) return true;
	}
	return true;
}

function mergePreviousItemsAfterReload(previousItems: (Misskey.entities.Note & MisskeyEntity)[], deletedNoteIds: Set<string>): void {
	const fetchedItems = paginator.items.value;
	if (previousItems.length === 0 || fetchedItems.length === 0) return;
	const oldestFetchedId = getOldestItemId(fetchedItems)!;

	const fetchedIds = new Set(fetchedItems.map(item => item.id));
	const missingPreviousItems = previousItems.filter(item => item.id < oldestFetchedId && !fetchedIds.has(item.id) && !deletedNoteIds.has(item.id));
	if (missingPreviousItems.length === 0) return;
	paginator.pushItems(missingPreviousItems);
	paginator.sortItemsNewestFirst();
}

async function reloadAfterStreamGap(generation: number) {
	if (!streamGapSnapshotMerged) {
		const snapshotIds = new Set(streamGapPreviousItems.map(item => item.id));
		for (const item of paginator.items.value) {
			if (!snapshotIds.has(item.id)) streamGapPreviousItems.push(item);
		}
		streamGapSnapshotMerged = true;
	}
	const previousItems = streamGapPreviousItems;
	const previousOldestId = getOldestItemId(previousItems);
	await paginator.reload();
	if (timelineDisposed) return;
	if (paginator.error.value) {
		failStreamResync(generation);
		return;
	}
	if (generation !== streamDirtyGeneration) return;
	if (previousOldestId != null && !await fetchReloadedHistoryCoverage(previousOldestId, generation)) return;
	if (paginator.fetchOlderFailed.value) {
		failStreamResync(generation);
		return;
	}
	mergePreviousItemsAfterReload(previousItems, streamGapDeletedNoteIds);
	clearStreamGapSnapshot();
	streamDirty = false;
	streamResyncFailureCount = 0;
	clearStreamResyncRetry();
	flushStreamDirtyNotes();
}

function resyncAfterStreamGap(): Promise<void> {
	if (timelineDisposed || !streamDirty || !paginatorReady || stream?.state !== 'connected') return Promise.resolve();
	if (streamResyncPromise != null) return streamResyncPromise;

	const generation = streamDirtyGeneration;
	streamResyncPromise = (async () => {
		if (props.src === 'role' || props.src === 'custom' || paginator.queuedAheadItemsDropped.value || streamDirtyNotesDropped || streamResyncFailureCount >= STREAM_RESYNC_RETRY_DELAYS.length) {
			await reloadAfterStreamGap(generation);
			return;
		}

		let caughtUp = false;
		for (let i = 0; i < MAX_STREAM_CATCH_UP_FETCHES; i++) {
			const fetched = await paginator.fetchNewer({ toQueue: true });
			if (timelineDisposed) return;
			if (fetched === -2) {
				failStreamResync(generation);
				return;
			}
			if (fetched === -1) {
				failStreamResync(generation);
				return;
			}
			if (paginator.queuedAheadItemsDropped.value) {
				await reloadAfterStreamGap(generation);
				return;
			}
			if (fetched < SECOND_FETCH_LIMIT) {
				caughtUp = true;
				break;
			}
		}

		if (caughtUp) {
			finishStreamResync(generation);
		} else {
			await reloadAfterStreamGap(generation);
		}
	})().finally(() => {
		streamResyncPromise = null;
		if (!timelineDisposed && generation !== streamDirtyGeneration && stream?.state === 'connected') void resyncAfterStreamGap();
	});
	return streamResyncPromise;
}

function onStreamConnected() {
	if (timelineDisposed) return;
	void resyncAfterStreamGap();
}

if (stream != null) {
	if (streamDirty) void resyncAfterStreamGap();
	stream.on('_disconnected_', onStreamDisconnected);
	stream.on('_connected_', onStreamConnected);
}

const connections = {
	antenna: null as Misskey.IChannelConnection<Misskey.Channels['antenna']> | null,
	homeTimeline: null as Misskey.IChannelConnection<Misskey.Channels['homeTimeline']> | null,
	localTimeline: null as Misskey.IChannelConnection<Misskey.Channels['localTimeline']> | null,
	hybridTimeline: null as Misskey.IChannelConnection<Misskey.Channels['hybridTimeline']> | null,
	globalTimeline: null as Misskey.IChannelConnection<Misskey.Channels['globalTimeline']> | null,
	main: null as Misskey.IChannelConnection<Misskey.Channels['main']> | null,
	userList: null as Misskey.IChannelConnection<Misskey.Channels['userList']> | null,
	channel: null as Misskey.IChannelConnection<Misskey.Channels['channel']> | null,
	roleTimeline: null as Misskey.IChannelConnection<Misskey.Channels['roleTimeline']> | null,
};

const customConnections: { dispose(): void }[] = [];

function connectChannel() {
	if (stream == null) return;
	if (props.src === 'custom') {
		if (props.customTimeline == null) return;
		type NoteConnection = { dispose(): void; on(event: 'note', callback: (note: Misskey.entities.Note) => void): void };
		const register = (connection: NoteConnection) => {
			connection.on('note', prepend);
			customConnections.push(connection);
		};
		const renoteFilter = customTimelineRenoteFilter(props.customTimeline);
		const replyFilter = customTimelineReplyFilter(props.customTimeline);
		const fileFilter = customTimelineFileFilter(props.customTimeline);
		const params = { withRenotes: renoteFilter !== 'exclude', withFiles: fileFilter === 'only' ? true : undefined };
		const withReplies = replyFilter !== 'exclude';
		const ltlAvailable = $i?.policies.ltlAvailable ?? false;
		const useHomeSource = props.customTimeline.useHome;
		const useLocalSource = props.customTimeline.useLocal && ltlAvailable;
		const useSocialSource = props.customTimeline.useSocial && ltlAvailable;
		if (useHomeSource && !useSocialSource) register(stream.useChannel('homeTimeline', { ...params, withReplies }));
		if (useLocalSource && !useSocialSource) register(stream.useChannel('localTimeline', { ...params, withReplies }));
		if (useSocialSource) register(stream.useChannel('hybridTimeline', { ...params, withReplies }));
		if (props.customTimeline.useGlobal && ($i?.policies.gtlAvailable ?? false)) register(stream.useChannel('globalTimeline', params));
		for (const listId of props.customTimeline.listIds) register(stream.useChannel('userList', { ...params, listId, withReplies }));
		for (const relayId of props.customTimeline.relayIds) register(stream.useChannel('relayTimeline', { relayId }));
	} else if (props.src === 'antenna') {
		if (props.antenna == null) return;
		connections.antenna = stream.useChannel('antenna', {
			antennaId: props.antenna,
		});
		connections.antenna.on('note', prepend);
		connections.antenna.on('noteMatched', (payload) => {
			if (!paginator.getRetainedIds().has(payload.noteId)) return;
			antennaMatchInfo.value = { ...antennaMatchInfo.value, [payload.noteId]: { matchedKeywords: payload.matchedKeywords, matchedExcludeKeywords: payload.matchedExcludeKeywords } };
		});
	} else if (props.src === 'home') {
		connections.homeTimeline = stream.useChannel('homeTimeline', {
			withRenotes: props.withRenotes,
			withFiles: props.onlyFiles ? true : undefined,
		});
		connections.main = stream.useChannel('main');
		connections.homeTimeline.on('note', prepend);
	} else if (props.src === 'local') {
		connections.localTimeline = stream.useChannel('localTimeline', {
			withRenotes: props.withRenotes,
			withReplies: props.withReplies,
			withFiles: props.onlyFiles ? true : undefined,
		});
		connections.localTimeline.on('note', prepend);
	} else if (props.src === 'social') {
		connections.hybridTimeline = stream.useChannel('hybridTimeline', {
			withRenotes: props.withRenotes,
			withReplies: props.withReplies,
			withFiles: props.onlyFiles ? true : undefined,
		});
		connections.hybridTimeline.on('note', prepend);
	} else if (props.src === 'global') {
		connections.globalTimeline = stream.useChannel('globalTimeline', {
			withRenotes: props.withRenotes,
			withFiles: props.onlyFiles ? true : undefined,
		});
		connections.globalTimeline.on('note', prepend);
	} else if (props.src === 'mentions') {
		connections.main = stream.useChannel('main');
		connections.main.on('mention', prepend);
	} else if (props.src === 'directs') {
		connections.main = stream.useChannel('main');
		connections.main.on('mention', note => {
			if (note.visibility === 'specified') {
				prepend(note);
			}
		});
	} else if (props.src === 'list') {
		if (props.list == null) return;
		connections.userList = stream.useChannel('userList', {
			withRenotes: props.withRenotes,
			withFiles: props.onlyFiles ? true : undefined,
			listId: props.list,
		});
		connections.userList.on('note', prepend);
	} else if (props.src === 'channel') {
		if (props.channel == null) return;
		connections.channel = stream.useChannel('channel', {
			channelId: props.channel,
		});
		connections.channel.on('note', prepend);
	} else if (props.src === 'role') {
		if (props.role == null) return;
		connections.roleTimeline = stream.useChannel('roleTimeline', {
			roleId: props.role,
		});
		connections.roleTimeline.on('note', prepend);
	}
}

function disconnectChannel() {
	while (customConnections.length > 0) customConnections.pop()?.dispose();
	for (const key in connections) {
		const conn = connections[key as keyof typeof connections];
		if (conn != null) {
			conn.dispose();
			connections[key as keyof typeof connections] = null;
		}
	}
}

onUnmounted(() => {
	timelineDisposed = true;
	clearStreamResyncRetry();
	if (stream != null) {
		stream.off('_disconnected_', onStreamDisconnected);
		stream.off('_connected_', onStreamConnected);
	}
});

if (store.s.realtimeMode) {
	connectChannel();
}

watch(() => [props.list, props.antenna, props.channel, props.role, props.withRenotes], () => {
	if (store.s.realtimeMode) {
		disconnectChannel();
		connectChannel();
	}
});
watch(() => props.withSensitive, reloadTimeline);
watch([
	prefer.r.aiTlFilterEnabled,
	prefer.r.openaiToken,
	prefer.r.openaiModel,
	prefer.r.openaiBaseUrl,
	prefer.r.aiTlFilterPrompt,
	prefer.r.aiTlFilterTriggerWords,
	prefer.r.aiTlFilterUseBio,
], () => {
	if (aiTlFilterScanTimer != null) window.clearTimeout(aiTlFilterScanTimer);
	aiTlFilterScanTimer = window.setTimeout(() => {
		aiTlFilterScanTimer = null;
		scanVisibleAiTlFilterNotes();
	}, 700);
});

onUnmounted(() => {
	if (aiTlFilterScanTimer != null) window.clearTimeout(aiTlFilterScanTimer);
	disconnectChannel();
});

function reloadTimeline() {
	return new Promise<void>((res) => {
		adInsertionCounter = 0;
		resetStreamSyncState();

		reloadCurrentTimeline().then(() => {
			res();
		});
	});
}

defineExpose({
	reloadTimeline,
});
</script>

<style lang="scss" module>
.transition_x_move {
	transition: transform 0.7s cubic-bezier(0.23, 1, 0.32, 1);
}

.transition_x_enterActive {
	transition: transform 0.7s cubic-bezier(0.23, 1, 0.32, 1), opacity 0.7s cubic-bezier(0.23, 1, 0.32, 1);

	&.note,
	.note {
		/* Skip Note Rendering有効時、TransitionGroupでnoteを追加するときに一瞬がくっとなる問題を抑制する */
		content-visibility: visible !important;
	}
}

.transition_x_leaveActive {
	transition: height 0.2s cubic-bezier(0,.5,.5,1), opacity 0.2s cubic-bezier(0,.5,.5,1);
}

.transition_x_enterFrom {
	opacity: 0;
	transform: translateY(max(-64px, -100%));
}

@supports (interpolate-size: allow-keywords) {
	.transition_x_leaveTo {
		interpolate-size: allow-keywords; // heightのtransitionを動作させるために必要
		height: 0;
	}
}

.transition_x_leaveTo {
	opacity: 0;
}

.notes {
	container-type: inline-size;
	background: var(--MI_THEME-panel);
}

.note:not(:empty) {
	border-bottom: solid 0.5px var(--MI_THEME-divider);
}

.new {
	--gapFill: 0.5px; // 上位ヘッダーの高さにフォントの関係などで少数が含まれると、レンダリングエンジンによっては隙間が表示されてしまうため、隙間を隠すために少しずらす

	position: sticky;
	top: calc(var(--MI-stickyTop, 0px) - var(--gapFill));
	z-index: 1000;
	width: 100%;
	box-sizing: border-box;
	padding: calc(10px + var(--gapFill)) 0 10px 0;
}

/* 疑似progressive blur */
.newBg1, .newBg2 {
	position: absolute;
	top: 0;
	left: 0;
	right: 0;
	bottom: 0;
}

.newBg1 {
	height: 100%;
	-webkit-backdrop-filter: var(--MI-blur, blur(2px));
	backdrop-filter: var(--MI-blur, blur(2px));
	mask-image: linear-gradient( /* 疑似Easing Linear Gradients */
		to top,
		rgb(0 0 0 / 0%) 0%,
		rgb(0 0 0 / 4.9%) 7.75%,
		rgb(0 0 0 / 10.4%) 11.25%,
		rgb(0 0 0 / 45%) 23.55%,
		rgb(0 0 0 / 55%) 26.45%,
		rgb(0 0 0 / 89.6%) 38.75%,
		rgb(0 0 0 / 95.1%) 42.25%,
		rgb(0 0 0 / 100%) 50%
	);
}

.newBg2 {
	height: 75%;
	-webkit-backdrop-filter: var(--MI-blur, blur(4px));
	backdrop-filter: var(--MI-blur, blur(4px));
	mask-image: linear-gradient( /* 疑似Easing Linear Gradients */
		to top,
		rgb(0 0 0 / 0%) 0%,
		rgb(0 0 0 / 4.9%) 15.5%,
		rgb(0 0 0 / 10.4%) 22.5%,
		rgb(0 0 0 / 45%) 47.1%,
		rgb(0 0 0 / 55%) 52.9%,
		rgb(0 0 0 / 89.6%) 77.5%,
		rgb(0 0 0 / 95.1%) 91.9%,
		rgb(0 0 0 / 100%) 100%
	);
}

.newButton {
	position: relative;
	display: block;
	padding: 6px 12px;
	border-radius: 999px;
	width: max-content;
	margin: auto;
	background: var(--MI_THEME-accent);
	color: var(--MI_THEME-fgOnAccent);
	font-size: 90%;

	&:hover {
		background: hsl(from var(--MI_THEME-accent) h s calc(l + 5));
	}

	&:active {
		background: hsl(from var(--MI_THEME-accent) h s calc(l - 5));
	}
}

.date {
	display: flex;
	font-size: 85%;
	align-items: center;
	justify-content: center;
	gap: 1em;
	padding: 8px 8px;
	margin: 0 auto;
	border-bottom: solid 0.5px var(--MI_THEME-divider);
}

.ad {
	padding: 8px;
	background-size: auto auto;
	background-image: repeating-linear-gradient(45deg, transparent, transparent 8px, var(--MI_THEME-bg) 8px, var(--MI_THEME-bg) 14px);
	border-bottom: solid 0.5px var(--MI_THEME-divider);

	&:empty {
		display: none;
	}
}

.more {
	display: block;
	width: 100%;
	box-sizing: border-box;
	padding: 16px;
	background: var(--MI_THEME-panel);
}
</style>
