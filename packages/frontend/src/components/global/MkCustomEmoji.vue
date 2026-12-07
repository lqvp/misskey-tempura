<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<img
	v-if="shouldMute"
	:class="[$style.root, { [$style.normal]: normal, [$style.noStyle]: noStyle }]"
	src="/client-assets/unknown.png"
	:title="alt"
	draggable="false"
	style="-webkit-user-drag: none;"
	@click="onClick"
/>
<img
	v-else-if="errored && fallbackToImage"
	:class="[$style.root, { [$style.normal]: normal, [$style.noStyle]: noStyle }]"
	src="/client-assets/dummy.png"
	:title="alt"
	draggable="false"
	style="-webkit-user-drag: none;"
/>
<span v-else-if="errored">:{{ displayEmojiName }}:</span>
<img
	v-else
	:class="[$style.root, { [$style.normal]: normal, [$style.noStyle]: noStyle }]"
	:src="url"
	:alt="alt"
	:title="alt"
	decoding="async"
	draggable="false"
	@error="errored = true"
	@load="errored = false"
	@click="onClick"
/>
</template>

<script lang="ts" setup>
import { computed, defineAsyncComponent, inject, ref, watch } from 'vue';
import { normalizeCustomEmojiName, isLocalCustomEmojiName, getCustomEmojiImagePath, isCustomEmojiImagePath, isRemoteEmojiReferenceName } from '@@/js/emoji-name.js';
import type { MenuItem } from '@/types/menu.js';
import { getProxiedImageUrl, getStaticImageUrl } from '@/utility/media-proxy.js';
import { customEmojis, customEmojisMap } from '@/custom-emojis.js';
import * as os from '@/os.js';
import { misskeyApi, misskeyApiGet } from '@/utility/misskey-api.js';
import { copyToClipboard } from '@/utility/copy-to-clipboard.js';
import { i18n } from '@/i18n.js';
import MkCustomEmojiDetailedDialog from '@/components/MkCustomEmojiDetailedDialog.vue';
import { $i } from '@/i.js';
import { prefer } from '@/preferences.js';
import { DI } from '@/di.js';
import { makeEmojiMuteKey, mute as muteEmoji, unmute as unmuteEmoji, checkMuted as checkEmojiMuted } from '@/utility/emoji-mute';
import { addToEmojiPalette } from '@/utility/emoji-palette.js';
import { resolveRemoteEmojiReferenceTarget } from '@/utility/remote-emoji-reference.js';

const props = defineProps<{
	name: string;
	normal?: boolean;
	noStyle?: boolean;
	host?: string | null;
	url?: string;
	useOriginalSize?: boolean;
	referenceTargetName?: string | null;
	referenceTargetHost?: string | null;
	menu?: boolean;
	menuReaction?: boolean;
	fallbackToImage?: boolean;
	ignoreMuted?: boolean;
}>();

const react = inject(DI.mfmEmojiReactCallback, null);

const customEmojiName = computed(() => normalizeCustomEmojiName(props.name));
const isLocal = computed(() => isLocalCustomEmojiName(customEmojiName.value, props.host));
const isReference = computed(() => {
	// customEmojisMap 自体は reactive ではないため、元の shallowRef に触れて再計算させる
	customEmojis.value;
	return isLocal.value && isRemoteEmojiReferenceName(customEmojiName.value) && !customEmojisMap.has(customEmojiName.value);
});
const explicitReferenceTarget = computed(() => {
	if (!isReference.value || props.referenceTargetName == null || props.referenceTargetHost == null) return null;
	return { name: props.referenceTargetName, host: props.referenceTargetHost };
});
const fetchedReferenceTarget = ref<{ name: string; host: string } | null>(null);
watch([customEmojiName, explicitReferenceTarget, isReference], ([name, explicitTarget], _, onCleanup) => {
	fetchedReferenceTarget.value = null;
	if (explicitTarget != null || !isReference.value) return;

	let cancelled = false;
	onCleanup(() => {
		cancelled = true;
	});
	void resolveRemoteEmojiReferenceTarget(name).then(target => {
		if (!cancelled) fetchedReferenceTarget.value = target;
	});
}, { immediate: true });
const referenceTarget = computed(() => explicitReferenceTarget.value ?? fetchedReferenceTarget.value);
const canManageLocalEmoji = computed(() => isLocal.value && !isReference.value);
const insertionEmojiKey = computed(() => `:${customEmojiName.value}${props.host != null && !customEmojiName.value.includes('@') ? `@${props.host}` : ''}:`);
const canonicalEmojiKey = computed(() => referenceTarget.value != null ? `:${referenceTarget.value.name}@${referenceTarget.value.host}:` : insertionEmojiKey.value);
const displayEmojiName = computed(() => referenceTarget.value?.name ?? customEmojiName.value);
const emojiCodeToMute = computed(() => referenceTarget.value != null
	? `:${referenceTarget.value.name}@${referenceTarget.value.host}:`
	: makeEmojiMuteKey(props));
const isMuted = checkEmojiMuted(emojiCodeToMute);
const shouldMute = computed(() => !props.ignoreMuted && isMuted.value);

const rawUrl = computed(() => {
	if (props.url) {
		return props.url;
	}
	if (isLocal.value) {
		// リモート絵文字参照はローカル絵文字一覧には載らないため、/emoji/ ルートへ解決を委ねる
		return customEmojisMap.get(customEmojiName.value)?.url
			?? (isReference.value ? getCustomEmojiImagePath(customEmojiName.value, null) : null);
	}
	return getCustomEmojiImagePath(customEmojiName.value, props.host);
});

const url = computed(() => {
	if (rawUrl.value == null) return undefined;

	const proxied =
		(isCustomEmojiImagePath(rawUrl.value) || (props.useOriginalSize && isLocal.value && !isReference.value))
			? rawUrl.value
			: getProxiedImageUrl(
				rawUrl.value,
				props.useOriginalSize ? undefined : 'emoji',
				false,
				true,
			);
	return prefer.s.disableShowingAnimatedImages
		? getStaticImageUrl(proxied)
		: proxied;
});

const alt = computed(() => `:${displayEmojiName.value}:`);
const errored = ref(url.value == null);

// url が差し替わったときに前の絵文字の読み込み失敗状態を引きずらないようにする
// (errored が立っている間は <img> 自体が描画されないので load イベントでは復帰できない)
watch(url, (v) => {
	errored.value = v == null;
});

function onClick(ev: PointerEvent) {
	if (props.menu) {
		const menuItems: MenuItem[] = [];

		menuItems.push({
			type: 'label',
			text: `:${props.name}:`,
		});

		if (isLocal.value) {
			menuItems.push({
				text: i18n.ts.copy,
				icon: 'ti ti-copy',
				action: () => {
					copyToClipboard(insertionEmojiKey.value);
				},
			});
		}

		if (props.menuReaction && react) {
			menuItems.push({
				text: i18n.ts.doReaction,
				icon: 'ti ti-plus',
				action: () => {
					react(canonicalEmojiKey.value);
				},
			});
		}

		const reactionEmojiPalette = prefer.s.emojiPaletteForReaction == null ? prefer.s.emojiPalettes[0] : prefer.s.emojiPalettes.find(palette => palette.id === prefer.s.emojiPaletteForReaction);
		if (reactionEmojiPalette != null && !reactionEmojiPalette.emojis.includes(canonicalEmojiKey.value)) {
			menuItems.push({
				text: i18n.ts.addToEmojiPicker,
				icon: 'ti ti-plus',
				action: () => {
					prefer.commit('emojiPalettes', prefer.s.emojiPalettes.map(palette => {
						if (palette.id !== reactionEmojiPalette.id) return palette;
						return {
							...palette,
							emojis: [...palette.emojis, canonicalEmojiKey.value],
						};
					}));
				},
			});
		}

		if (canManageLocalEmoji.value) {
			menuItems.push({
				type: 'divider',
			}, {
				text: i18n.ts.info,
				icon: 'ti ti-info-circle',
				action: async () => {
					const { dispose } = os.popup(MkCustomEmojiDetailedDialog, {
						emoji: await misskeyApiGet('emoji', {
							name: customEmojiName.value,
						}),
					}, {
						closed: () => dispose(),
					});
				},
			});
		}

		if (isMuted.value) {
			menuItems.push({
				text: i18n.ts.emojiUnmute,
				icon: 'ti ti-mood-smile',
				action: async () => {
					await unmute();
				},
			});
		} else {
			menuItems.push({
				text: i18n.ts.emojiMute,
				icon: 'ti ti-mood-off',
				action: async () => {
					await mute();
				},
			});
		}

		if (isLocal.value) {
			menuItems.push({
				text: i18n.ts.addToEmojiPalette,
				icon: 'ti ti-palette',
				action: () => {
					addToEmojiPalette(canonicalEmojiKey.value);
				},
			});
		}

		if (($i?.isModerator ?? $i?.isAdmin) && canManageLocalEmoji.value) {
			menuItems.push({
				type: 'divider',
			}, {
				text: i18n.ts.edit,
				icon: 'ti ti-pencil',
				action: async () => {
					await edit(props.name);
				},
			});
		}

		os.popupMenu(menuItems, ev.currentTarget ?? ev.target);
	}
}

async function edit(name: string) {
	const emoji = await misskeyApi('emoji', {
		name: name,
	});
	const { dispose } = await os.popupAsyncWithDialog(import('@/pages/emoji-edit-dialog.vue').then(x => x.default), {
		emoji: emoji,
	}, {
		closed: () => dispose(),
	});
}

function mute() {
	// 確認ダイアログを開いている間に props が変わっても、ダイアログに出したものと同じ絵文字を対象にする
	const targetEmojiCode = emojiCodeToMute.value;
	const titleEmojiName = referenceTarget.value == null && isLocal.value
		? `:${customEmojiName.value}:`
		: targetEmojiCode;
	os.confirm({
		type: 'question',
		title: i18n.tsx.muteX({ x: titleEmojiName }),
	}).then(({ canceled }) => {
		if (canceled) {
			return;
		}
		muteEmoji(targetEmojiCode);
	});
}

function unmute() {
	const targetEmojiCode = emojiCodeToMute.value;
	const titleEmojiName = referenceTarget.value == null && isLocal.value
		? `:${customEmojiName.value}:`
		: targetEmojiCode;
	os.confirm({
		type: 'question',
		title: i18n.tsx.unmuteX({ x: titleEmojiName }),
	}).then(({ canceled }) => {
		if (canceled) {
			return;
		}
		unmuteEmoji(targetEmojiCode);
	});
}

</script>

<style lang="scss" module>
.root {
	height: 2em;
	vertical-align: middle;
	-webkit-user-drag: none;
	transition: transform 0.2s ease;

	&:hover {
		transform: scale(1.2);
	}
}

.normal {
	height: 1.25em;
	vertical-align: -0.25em;

	&:hover {
		transform: none;
	}
}

.noStyle {
	height: auto !important;
}
</style>
