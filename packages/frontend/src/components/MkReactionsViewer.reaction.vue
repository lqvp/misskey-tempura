<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<button
	ref="buttonEl"
	v-ripple="canToggle"
	class="_button"
	:class="[$style.root, { [$style.reacted]: isReacted, [$style.canToggle]: (isLocal && canToggle), [$style.canToggleFallback]: props.reaction.includes('@'), [$style.small]: prefer.s.reactionsDisplaySize === 'small', [$style.large]: prefer.s.reactionsDisplaySize === 'large' }]"
	@click="toggleReaction()"
	@contextmenu.prevent.stop="menu"
>
	<MkReactionIcon style="pointer-events: none;" :class="prefer.s.limitWidthOfReaction ? $style.limitWidth : ''" :reaction="reaction" :emojiUrl="reactionEmojis[emojiName]"/>
	<span v-if="!hideReactionCount" :class="$style.count">{{ count }}</span>
</button>
</template>

<script lang="ts" setup>
import { computed, inject, onMounted, shallowRef, useTemplateRef, watch } from 'vue';
import * as Misskey from 'misskey-js';
import { getUnicodeEmojiOrNull } from '@@/js/emojilist.js';
import type { UnicodeEmojiDef } from '@@/js/emojilist.js';
import { getEmojiNameFromReaction, isLocalCustomEmojiReaction, normalizeReactionForCompare } from '@@/js/emoji-name.js';
import MkCustomEmojiDetailedDialog from './MkCustomEmojiDetailedDialog.vue';
import type { MenuItem } from '@/types/menu';
import XDetails from '@/components/MkReactionsViewer.details.vue';
import MkReactionIcon from '@/components/MkReactionIcon.vue';
import * as os from '@/os.js';
import { misskeyApi, misskeyApiGet } from '@/utility/misskey-api.js';
import { useTooltip } from '@/composables/use-tooltip.js';
import { $i } from '@/i.js';
import MkReactionEffect from '@/components/MkReactionEffect.vue';
import { i18n } from '@/i18n.js';
import * as sound from '@/utility/sound.js';
import { checkReactionPermissions } from '@/utility/check-reaction-permissions.js';
import { customEmojisMap } from '@/custom-emojis.js';
import { prefer } from '@/preferences.js';
import { DI } from '@/di.js';
import { noteEvents } from '@/utility/note-events.js';
import { mute as muteEmoji, unmute as unmuteEmoji, checkMuted as isEmojiMuted } from '@/utility/emoji-mute.js';
import { addToEmojiPalette } from '@/utility/emoji-palette.js';
import { haptic } from '@/utility/haptic.js';

const props = defineProps<{
	note: Misskey.entities.Note;
	noteId: Misskey.entities.Note['id'];
	reaction: string;
	reactionEmojis: Misskey.entities.Note['reactionEmojis'];
	myReaction: Misskey.entities.Note['myReaction'];
	myReactions?: Misskey.entities.Note['myReactions'];
	count: number;
	isInitial: boolean;
}>();

const mock = inject(DI.mock, false);

const emit = defineEmits<{
	(ev: 'reactionToggled', emoji: string, newCount: number): void;
}>();

const buttonEl = useTemplateRef('buttonEl');

const emojiName = computed(() => getEmojiNameFromReaction(props.reaction));

const unicodeEmoji = shallowRef<UnicodeEmojiDef | null | undefined>(undefined);
let unicodeEmojiLoadVersion = 0;
watch(() => props.reaction, (reaction) => {
	const version = ++unicodeEmojiLoadVersion;
	unicodeEmoji.value = undefined;
	if (reaction.includes(':')) {
		unicodeEmoji.value = null;
		return;
	}
	void getUnicodeEmojiOrNull(reaction).then(emoji => {
		if (version === unicodeEmojiLoadVersion) unicodeEmoji.value = emoji;
	}).catch(() => {
		if (version === unicodeEmojiLoadVersion) unicodeEmoji.value = null;
	});
}, { immediate: true });

const isLocalCustomEmoji = computed(() => isLocalCustomEmojiReaction(props.reaction));

function getReactionName(reaction: string, formated = false) {
	const r = reaction.replace(/:/g, '').replace(/@.*/, '');
	return formated ? `:${r}:` : r;
}

const isLocal = computed(() => !props.reaction.match(/@\w/));
const isAvailable = computed(() => isLocal.value ? true : customEmojisMap.has(getReactionName(props.reaction)));

const isReacted = computed(() => {
	const myReactions = props.myReactions ?? (props.myReaction ? [props.myReaction] : []);
	return myReactions.some(myReaction => normalizeReactionForCompare(myReaction) === normalizeReactionForCompare(props.reaction));
});

const canToggle = computed(() => {
	if ($i == null) return false;
	if (isReacted.value) return true;
	const emoji = customEmojisMap.get(emojiName.value) ?? unicodeEmoji.value;
	const permissionTarget = emoji ?? props.reaction;
	if (!checkReactionPermissions($i, props.note, permissionTarget)) return false;

	return emoji != null || !isLocal.value || unicodeEmoji.value === undefined;
});

const canGetInfo = computed(() => props.reaction.includes(':'));

const plainReaction = computed(() => customEmojisMap.has(emojiName.value) ? getReactionName(props.reaction, true) : props.reaction);

const hideReactionCount = computed(() => {
	switch (prefer.s.hideReactionCount) {
		case 'none': return false;
		case 'all': return true;
		case 'self': return props.note.userId === $i?.id;
		case 'others': return props.note.userId !== $i?.id;
		default: return false;
	}
});

function emitReacted(userId: Misskey.entities.User['id']) {
	let emoji: { name: string; url: string } | undefined;
	if (isLocal.value) {
		emoji = customEmojisMap.get(emojiName.value);
		if (emoji == null && unicodeEmoji.value === null) return;
	} else {
		// ローカルに無いリモート絵文字はノートに付いている絵文字情報を使う
		const name = props.reaction.replace(/^:|:$/g, '');
		const url = props.reactionEmojis[name];
		if (url == null) return;
		emoji = { name, url };
	}

	noteEvents.emit(`reacted:${props.noteId}`, {
		userId,
		reaction: props.reaction,
		emoji,
	});
}

async function toggleReaction() {
	if (!canToggle.value) return;
	if ($i == null) return;

	const me = $i;
	const reaction = getReactionName(props.reaction, true);

	if (isReacted.value) {
		const confirm = await os.confirm({
			type: 'warning',
			text: i18n.ts.cancelReactionConfirm,
		});
		if (confirm.canceled) return;

		if (mock) {
			emit('reactionToggled', reaction, (props.count - 1));
			return;
		}

		misskeyApi('notes/reactions/delete', {
			noteId: props.noteId,
			reaction: props.reaction,
		}).then(() => {
			noteEvents.emit(`unreacted:${props.noteId}`, {
				userId: me.id,
				reaction: props.reaction,
			});
		});
	} else {
		if (prefer.s.enableReactionConfirm) {
			const confirm = await os.confirm({
				type: 'info',
				text: i18n.ts.addReactionConfirm,
			});
			if (confirm.canceled) return;
		} else if (prefer.s.confirmOnReact) {
			const confirm = await os.confirm({
				type: 'question',
				text: i18n.tsx.reactAreYouSure({ emoji: props.reaction.replace('@.', '') }),
			});
			if (confirm.canceled) return;
		}

		sound.playMisskeySfx('reaction');
		haptic();

		if (mock) {
			emit('reactionToggled', reaction, (props.count + 1));
			return;
		}

		misskeyApi('notes/reactions/create', {
			noteId: props.noteId,
			reaction: props.reaction,
		}).then(() => {
			emitReacted(me.id);
		});
	}
}

async function menu(ev: PointerEvent) {
	let menuItems: MenuItem[] = [];

	if (isLocalCustomEmoji.value) {
		menuItems.push({
			text: i18n.ts.info,
			icon: 'ti ti-info-circle',
			action: async () => {
				const { dispose } = os.popup(MkCustomEmojiDetailedDialog, {
					emoji: await misskeyApiGet('emoji', {
						name: emojiName.value,
					}),
				}, {
					closed: () => dispose(),
				});
			},
		});
	}

	if (isEmojiMuted(props.reaction).value) {
		menuItems.push({
			text: i18n.ts.emojiUnmute,
			icon: 'ti ti-mood-smile',
			action: () => {
				os.confirm({
					type: 'question',
					title: i18n.tsx.unmuteX({ x: isLocalCustomEmoji.value ? `:${emojiName.value}:` : props.reaction }),
				}).then(({ canceled }) => {
					if (canceled) return;
					unmuteEmoji(props.reaction);
				});
			},
		});
	} else {
		menuItems.push({
			text: i18n.ts.emojiMute,
			icon: 'ti ti-mood-off',
			action: () => {
				os.confirm({
					type: 'question',
					title: i18n.tsx.muteX({ x: isLocalCustomEmoji.value ? `:${emojiName.value}:` : props.reaction }),
				}).then(({ canceled }) => {
					if (canceled) return;
					muteEmoji(props.reaction);
				});
			},
		});
	}

	if (canToggle.value) {
		menuItems.push({
			text: i18n.ts.addToEmojiPalette,
			icon: 'ti ti-palette',
			action: () => {
				addToEmojiPalette(isLocalCustomEmoji.value ? `:${emojiName.value}:` : props.reaction);
			},
		});
	}

	os.popupMenu(menuItems, ev.currentTarget ?? ev.target);
}

function anime() {
	if (window.document.hidden || !prefer.s.animation || buttonEl.value == null) return;

	const rect = buttonEl.value.getBoundingClientRect();
	const x = rect.left + 16;
	const y = rect.top + (buttonEl.value.offsetHeight / 2);
	const { dispose } = os.popup(MkReactionEffect, { reaction: props.reaction, x, y }, {
		end: () => dispose(),
	});
}

watch(() => props.count, (newCount, oldCount) => {
	if (oldCount < newCount) anime();
});

onMounted(() => {
	if (!props.isInitial) anime();
});

if (!mock) {
	useTooltip(buttonEl, async (showing) => {
		if (buttonEl.value == null) return;

		const reactions = !prefer.s.hideReactionUsers ? await misskeyApi('notes/reactions', {
			noteId: props.noteId,
			type: props.reaction,
			limit: 10,
		}) : [];

		const users = reactions.map(x => x.user);
		const count = users.length;

		const { dispose } = os.popup(XDetails, {
			showing,
			reaction: props.reaction,
			users,
			count,
			anchorElement: buttonEl.value,
		}, {
			closed: () => dispose(),
		});
	}, 100);
}
</script>

<style lang="scss" module>
.root {
	display: inline-flex;
	height: 42px;
	padding: 0 6px;
	font-size: 1.5em;
	border-radius: 6px;
	align-items: center;
	justify-content: center;

	&.canToggle {
		background: var(--MI_THEME-buttonBg);

		&:hover {
			background: rgba(0, 0, 0, 0.1);
		}
	}

	&.canToggleFallback:not(.canToggle):not(.reacted) {
		box-sizing: border-box;
		border: 2px dashed var(--MI_THEME-switchBg);

		&.small {
			border-width: 1px;
			border-color: var(--MI_THEME-buttonBgSub);
		}

		&:hover {
			background: rgba(0, 0, 0, 0.1);
		}
	}

	&:not(.canToggle):not(.canToggleFallback) {
		cursor: default;
	}

	&.small {
		height: 32px;
		font-size: 1em;
		border-radius: 4px;

		> .count {
			font-size: 0.9em;
			line-height: 32px;
		}
	}

	&.large {
		height: 52px;
		font-size: 2em;
		border-radius: 8px;

		> .count {
			font-size: 0.6em;
			line-height: 52px;
		}
	}

	&.reacted, &.reacted:hover {
		background: var(--MI_THEME-accentedBg);
		color: var(--MI_THEME-accent);
		box-shadow: 0 0 0 1px var(--MI_THEME-accent) inset;

		> .count {
			color: var(--MI_THEME-accent);
		}

		> .icon {
			filter: drop-shadow(0 0 2px rgba(0, 0, 0, 0.5));
		}
	}
}

.limitWidth {
	max-width: 70px;
	object-fit: contain;
}

.count {
	font-size: 0.7em;
	line-height: 42px;
	margin: 0 0 0 4px;
}
</style>
