<!--
SPDX-FileCopyrightText: lqvp
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="$style.root">
	<template v-for="action in visibleActions" :key="action">
		<button v-if="action === 'reply'" :class="buttonClass" class="_button" :aria-label="noteFooterItemDef.reply.title" @click="emit('reply')">
			<i class="ti ti-arrow-back-up"></i>
			<p v-if="note.repliesCount > 0" :class="countClass">{{ number(note.repliesCount) }}</p>
		</button>
		<button
			v-else-if="action === 'renote' && canRenote"
			:ref="registerRenoteRef"
			:class="buttonClass"
			class="_button"
			:aria-label="noteFooterItemDef.renote.title"
			@mousedown.prevent="emit('renote')"
		>
			<i class="ti ti-repeat"></i>
			<p v-if="note.renoteCount > 0" :class="countClass">{{ number(note.renoteCount) }}</p>
		</button>
		<button v-else-if="action === 'renote'" :class="buttonClass" class="_button" :aria-label="noteFooterItemDef.renote.title" disabled>
			<i class="ti ti-ban"></i>
		</button>
		<button v-else-if="action === 'like'" :ref="registerLikeRef" v-tooltip="i18n.ts.like" :class="buttonClass" class="_button" :aria-label="noteFooterItemDef.like.title" @click="emit('toggleHeartReact')">
			<i class="ti ti-heart"></i>
		</button>
		<button v-else-if="action === 'reaction'" :ref="registerReactionRef" :class="buttonClass" class="_button" :aria-label="noteFooterItemDef.reaction.title" @click="emit('toggleReact')">
			<i v-if="note.reactionAcceptance === 'likeOnly' && reactiveNote.myReaction != null" class="ti ti-heart-filled" style="color: var(--MI_THEME-love);"></i>
			<i v-else-if="reactiveNote.myReaction != null" class="ti ti-minus" style="color: var(--MI_THEME-accent);"></i>
			<i v-else-if="note.reactionAcceptance === 'likeOnly'" class="ti ti-heart"></i>
			<i v-else class="ti ti-mood-plus"></i>
			<p v-if="(note.reactionAcceptance === 'likeOnly' || prefer.r.showReactionsCount.value) && reactiveNote.reactionCount > 0" :class="countClass">{{ number(reactiveNote.reactionCount) }}</p>
		</button>
		<button v-else-if="action === 'clip'" :ref="registerClipRef" :class="buttonClass" class="_button" :aria-label="noteFooterItemDef.clip.title" @mousedown.prevent="emit('clip')">
			<i class="ti ti-paperclip"></i>
		</button>
		<button v-else-if="action === 'menu'" :ref="registerMenuRef" :class="buttonClass" class="_button" :aria-label="noteFooterItemDef.menu.title" @mousedown.prevent="emit('menu')">
			<i class="ti ti-dots"></i>
		</button>
		<button v-else v-tooltip="noteFooterItemDef[action].title" :class="buttonClass" class="_button" :aria-label="noteFooterItemDef[action].title" @click="emit('menuAction', action, $event)">
			<i class="ti" :class="noteFooterItemDef[action].icon"></i>
		</button>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import * as Misskey from 'misskey-js';
import { prefer } from '@/preferences.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { instance } from '@/instance.js';
import number from '@/filters/number.js';
import { isSupportShare } from '@/utility/navigator.js';
import { getEffectiveNoteFooterActions, isNoteFooterMenuActionAvailable, isNoteFooterMenuActionKey, noteFooterItemDef } from '@/utility/note-footer.js';
import type { NoteFooterActionKey } from '@/utility/note-footer.js';
import type { ReactiveNoteData } from '@/composables/use-note-capture.js';

const props = defineProps<{
	note: Misskey.entities.Note;
	reactiveNote: ReactiveNoteData;
	canRenote: boolean;
	buttonClass: string;
	countClass: string;
	currentClip?: Misskey.entities.Clip | null;
	currentAntenna?: Misskey.entities.Antenna | null;
	registerButtonRef: (action: NoteFooterActionKey, el: unknown) => void;
}>();

const emit = defineEmits<{
	(ev: 'reply'): void;
	(ev: 'renote'): void;
	(ev: 'toggleReact'): void;
	(ev: 'toggleHeartReact'): void;
	(ev: 'clip'): void;
	(ev: 'menu'): void;
	(ev: 'menuAction', action: NoteFooterActionKey, mouseEvent: MouseEvent): void;
}>();

const webTranslatorAvailable = (
	'LanguageDetector' in window &&
	'Translator' in window
);

const actions = computed(() => getEffectiveNoteFooterActions(prefer.r.noteFooterActions.value, prefer.r.showClipButtonInNoteFooter.value));

const visibleActions = computed(() => actions.value.filter(action => {
	if (action === 'like') {
		return props.note.reactionAcceptance !== 'likeOnly' && props.reactiveNote.myReaction == null && prefer.r.showLikeButton.value;
	}
	if (!isNoteFooterMenuActionKey(action)) return true;
	return isNoteFooterMenuActionAvailable(action, {
		note: props.note,
		signedIn: $i != null,
		userId: $i?.id,
		isModerator: $i?.isModerator,
		isAdmin: $i?.isAdmin,
		directRenote: prefer.r.directRenote.value,
		devMode: prefer.r.devMode.value,
		shareSupported: isSupportShare(),
		webTranslatorAvailable: prefer.r['experimental.enableWebTranslatorApi'].value && webTranslatorAvailable,
		canUseTranslator: $i?.policies.canUseTranslator ?? false,
		translatorAvailable: instance.translatorAvailable,
		canUseLlm: Boolean(($i?.policies.canUseGeminiLLMAPI ?? false) || prefer.r.openaiToken.value),
		canUseMakePrivate: $i?.policies.canUseMakePrivate ?? false,
		currentClip: props.currentClip,
		currentAntenna: props.currentAntenna,
	});
}));

function registerButtonRef(action: NoteFooterActionKey, el: unknown) {
	props.registerButtonRef(action, el);
}

const registerRenoteRef = (el: unknown) => registerButtonRef('renote', el);
const registerLikeRef = (el: unknown) => registerButtonRef('like', el);
const registerReactionRef = (el: unknown) => registerButtonRef('reaction', el);
const registerClipRef = (el: unknown) => registerButtonRef('clip', el);
const registerMenuRef = (el: unknown) => registerButtonRef('menu', el);
</script>

<style lang="scss" module>
.root {
	display: contents;
}
</style>
