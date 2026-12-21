<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<component
	:is="prefer.s.animation ? TransitionGroup : 'div'"
	:enterActiveClass="$style.transition_x_enterActive"
	:leaveActiveClass="$style.transition_x_leaveActive"
	:enterFromClass="$style.transition_x_enterFrom"
	:leaveToClass="$style.transition_x_leaveTo"
	:moveClass="$style.transition_x_move"
	tag="div" :class="$style.root"
>
	<XReaction
		v-for="[reaction, count] in filteredReactions"
		:key="reaction"
		:reaction="reaction"
		:reactionEmojis="props.reactionEmojis"
		:count="count"
		:isInitial="initialReactions.has(reaction)"
		:note="props.note"
		:noteId="props.noteId"
		:myReaction="props.myReaction"
		:myReactions="props.myReactions"
		@reactionToggled="onMockToggleReaction"
	/>
	<slot v-if="hasMoreReactions" name="more"></slot>
</component>
</template>

<script lang="ts" setup>
import * as Misskey from 'misskey-js';
import { inject, watch, ref, computed, onBeforeUnmount } from 'vue';
import { TransitionGroup } from 'vue';
import { isSupportedEmoji } from '@@/js/emojilist.js';
import { getEmojiNameFromReaction, isLocalCustomEmojiReaction } from '@@/js/emoji-name.js';
import XReaction from '@/components/MkReactionsViewer.reaction.vue';
import { $i } from '@/i.js';
import { prefer } from '@/preferences.js';
import { customEmojisMap } from '@/custom-emojis.js';
import { DI } from '@/di.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { useGlobalEvent } from '@/events.js';
import { noteEvents } from '@/utility/note-events.js';

const props = withDefaults(defineProps<{
	note: Misskey.entities.Note;
	noteId: Misskey.entities.Note['id'];
	reactions: Misskey.entities.Note['reactions'];
	reactionEmojis: Misskey.entities.Note['reactionEmojis'];
	myReaction: Misskey.entities.Note['myReaction'];
	myReactions?: Misskey.entities.Note['myReactions'];
	maxNumber?: number;
}>(), {
	maxNumber: Infinity,
});

const mock = inject(DI.mock, false);

const emit = defineEmits<{
	(ev: 'mockUpdateMyReaction', emoji: string, delta: number): void;
}>();

const initialReactions = ref(new Set<string>());

const _reactions = ref<[string, number][]>([]);
const hasMoreReactions = ref(false);
const visibleReactions = ref<Set<string> | null>(null);
let visibilityRevision = 0;
let visibilityResultsNoteId: string | null = null;
const reactionVisibilityResults = new Map<string, { count: number; visible: boolean }>();

function normalizeVisibilityReaction(reaction: string): string {
	let normalizedName = reaction.replace(/^:(\w+):$/, ':$1@.:');
	normalizedName = normalizedName.match('\u200d') ? normalizedName : normalizedName.replace(/\ufe0f/g, '');
	return normalizedName;
}

function invalidateReactionVisibility(ctx: { reaction: string }): void {
	reactionVisibilityResults.delete(ctx.reaction);
	reactionVisibilityResults.delete(normalizeVisibilityReaction(ctx.reaction));
}

function onFetchedDiff(): void {
	reactionVisibilityResults.clear();
	updateVisibility();
}

let reactionEventsNoteId = props.noteId;
noteEvents.on(`reacted:${reactionEventsNoteId}`, invalidateReactionVisibility);
noteEvents.on(`unreacted:${reactionEventsNoteId}`, invalidateReactionVisibility);
noteEvents.on(`diffFetched:${reactionEventsNoteId}`, onFetchedDiff);
watch(() => props.noteId, (noteId, previousNoteId) => {
	noteEvents.off(`reacted:${previousNoteId}`, invalidateReactionVisibility);
	noteEvents.off(`unreacted:${previousNoteId}`, invalidateReactionVisibility);
	noteEvents.off(`diffFetched:${previousNoteId}`, onFetchedDiff);
	reactionEventsNoteId = noteId;
	noteEvents.on(`reacted:${reactionEventsNoteId}`, invalidateReactionVisibility);
	noteEvents.on(`unreacted:${reactionEventsNoteId}`, invalidateReactionVisibility);
	noteEvents.on(`diffFetched:${reactionEventsNoteId}`, onFetchedDiff);
});
onBeforeUnmount(() => {
	noteEvents.off(`reacted:${reactionEventsNoteId}`, invalidateReactionVisibility);
	noteEvents.off(`unreacted:${reactionEventsNoteId}`, invalidateReactionVisibility);
	noteEvents.off(`diffFetched:${reactionEventsNoteId}`, onFetchedDiff);
});

const filteredReactions = computed(() => {
	if (visibleReactions.value == null) {
		// まだ取得が完了していない場合は全て表示（ちらつき防止）
		return _reactions.value;
	}
	return _reactions.value.filter(([reaction]) => visibleReactions.value?.has(reaction));
});

async function updateVisibility() {
	const revision = ++visibilityRevision;
	if (!prefer.s.reactionChecksMuting) {
		visibleReactions.value = new Set(Object.keys(props.reactions));
		return;
	}

	if (visibilityResultsNoteId !== props.noteId) {
		visibilityResultsNoteId = props.noteId;
		reactionVisibilityResults.clear();
	}

	const reactionTypes = Object.keys(props.reactions).filter(type => props.reactions[type] > 0);
	for (const type of [...reactionVisibilityResults.keys()]) {
		if (!reactionTypes.includes(type)) reactionVisibilityResults.delete(type);
	}
	const results = await Promise.all(reactionTypes.map(async type => {
		const count = props.reactions[type];
		const cached = reactionVisibilityResults.get(type);
		if (cached?.count === count) return cached.visible;
		try {
			const reactions = await misskeyApi('notes/reactions', {
				noteId: props.noteId,
				type,
				limit: 1,
			});
			const visible = reactions.length > 0;
			reactionVisibilityResults.set(type, { count, visible });
			return visible;
		} catch (error) {
			console.error(error);
			// 取得失敗で確認済みの非表示状態まで戻さない。未確認の種類だけ従来どおり表示側に倒す。
			return cached?.visible ?? true;
		}
	}));
	if (revision === visibilityRevision) visibleReactions.value = new Set(reactionTypes.filter((_, i) => results[i]));
}

watch([() => props.noteId, () => prefer.s.reactionChecksMuting], () => {
	updateVisibility();
});

useGlobalEvent('userRelationsChanged', () => {
	reactionVisibilityResults.clear();
	updateVisibility();
});

function onMockToggleReaction(emoji: string, count: number) {
	if (!mock) return;

	const i = _reactions.value.findIndex((item) => item[0] === emoji);
	if (i < 0) return;

	emit('mockUpdateMyReaction', emoji, (count - _reactions.value[i][1]));
}

const unicodeEmojiSupport = ref(new Map<string, boolean>());
const unicodeEmojiSupportVersion = ref(0);

function isUnicodeEmojiSupported(reaction: string): boolean {
	if (reaction.includes(':')) return false;
	const cached = unicodeEmojiSupport.value.get(reaction);
	if (cached != null) return cached;

	void isSupportedEmoji(reaction).then(supported => {
		if (unicodeEmojiSupport.value.has(reaction)) return;
		const next = new Map(unicodeEmojiSupport.value);
		next.set(reaction, supported);
		unicodeEmojiSupport.value = next;
		unicodeEmojiSupportVersion.value++;
	}).catch(() => {});

	// 実在する Unicode リアクションの並びが遅延ロード中に逆転しないよう、確定までは利用可能扱いにする
	return true;
}

function canReact(reaction: string) {
	if (!$i) return false;
	// TODO: CheckPermissions
	return isLocalCustomEmojiReaction(reaction)
		? customEmojisMap.has(getEmojiNameFromReaction(reaction))
		: isUnicodeEmojiSupported(reaction);
}

let isInitialReactionSet = false;

function updateReactions(newSource: Misskey.entities.Note['reactions'], resortExisting = false) {
	if (!isInitialReactionSet) {
		initialReactions.value = new Set(Object.keys(newSource));
		isInitialReactionSet = true;
	}
	updateVisibility();

	let newReactions: [string, number][] = [];
	hasMoreReactions.value = Object.keys(newSource).length > props.maxNumber;

	const existingReactions = _reactions.value.filter(([reaction]) => reaction in newSource && newSource[reaction] !== 0);
	if (resortExisting && prefer.s.showAvailableReactionsFirstInNote) {
		existingReactions.sort(([emojiA, countA], [emojiB, countB]) => {
			if (!canReact(emojiA) && canReact(emojiB)) return 1;
			if (canReact(emojiA) && !canReact(emojiB)) return -1;
			return countB - countA;
		});
	}
	for (const r of existingReactions) {
		r[1] = newSource[r[0]];
	}

	const newReactionsNames = existingReactions.map(([x]) => x);
	const sortedNew = Object.entries(newSource)
		.sort(([emojiA, countA], [emojiB, countB]) => {
			if (prefer.s.showAvailableReactionsFirstInNote) {
				if (!canReact(emojiA) && canReact(emojiB)) return 1;
				if (canReact(emojiA) && !canReact(emojiB)) return -1;
				return countB - countA;
			} else {
				return countB - countA;
			}
		})
		.filter(([y]) => !newReactionsNames.includes(y));

	newReactions = [...existingReactions, ...sortedNew].slice(0, props.maxNumber);

	const myReactions = props.myReactions ?? (props.myReaction ? [props.myReaction] : []);
	for (const myReaction of myReactions) {
		if (!newReactions.some(([x]) => x === myReaction)) {
			newReactions.push([myReaction, newSource[myReaction]]);
		}
	}

	_reactions.value = newReactions;
}

watch(() => props.reactions, (newSource) => updateReactions(newSource), { immediate: true, deep: true });
watch(unicodeEmojiSupportVersion, () => updateReactions(props.reactions, true));
</script>

<style lang="scss" module>
.transition_x_move,
.transition_x_enterActive,
.transition_x_leaveActive {
	transition: opacity 0.2s cubic-bezier(0,.5,.5,1), transform 0.2s cubic-bezier(0,.5,.5,1) !important;
}
.transition_x_enterFrom,
.transition_x_leaveTo {
	opacity: 0;
	transform: scale(0.7);
}
.transition_x_leaveActive {
	position: absolute;
}

.root {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 4px;

	&:empty {
		display: none;
	}
}
</style>
