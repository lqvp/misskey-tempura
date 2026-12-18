/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, ref, watch } from 'vue';
import type { Ref } from 'vue';
import * as mfm from 'mfm-js';
import * as Misskey from 'misskey-js';
import { isLink } from '@@/js/is-link.js';
import { shouldCollapsed } from '@@/js/collapsed.js';
import { host } from '@@/js/config.js';
import { pleaseLogin } from '@/utility/please-login.js';
import type { OpenOnRemoteOptions } from '@/utility/please-login.js';
import { checkWordMute } from '@/utility/check-word-mute.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import * as sound from '@/utility/sound.js';
import * as os from '@/os.js';
import { reactionPicker } from '@/utility/reaction-picker.js';
import { extractUrlFromMfm } from '@/utility/extract-url-from-mfm.js';
import { getNoteClipMenu, getNoteMenu, getRenoteMenu, getAbuseNoteMenu, getCopyNoteLinkMenu, performDefaultRenote, runNoteFooterMenuAction } from '@/utility/get-note-menu.js';
import { noteEvents, useNoteCapture } from '@/composables/use-note-capture.js';
import { deepClone } from '@/utility/clone.js';
import { useTooltip } from '@/composables/use-tooltip.js';
import { claimAchievement } from '@/utility/achievements.js';
import { showMovedDialog } from '@/utility/show-moved-dialog.js';
import { getAppearNote } from '@/utility/get-appear-note.js';
import { normalizeNote } from '@/utility/normalize-note.js';
import { useViewedRenotes } from '@/composables/useViewedRenotes.js';
import { prefer } from '@/preferences.js';
import { canRenoteNote, getEffectiveNoteFooterActions } from '@/utility/note-footer.js';
import { updateCachedClipNotesCount } from '@/cache.js';
import { getPluginHandlers } from '@/plugin.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { globalEvents, useGlobalEvent } from '@/events.js';
import { getAiTlFilterVerdictForNote } from '@/utility/tempura-script/ai-tl-filter/index.js';
import { isAiTlFilterVerdict } from '@/utility/tempura-script/ai-tl-filter/core.js';
import type { AiTlFilterVerdict } from '@/utility/tempura-script/ai-tl-filter/core.js';
import MkUsersTooltip from '@/components/MkUsersTooltip.vue';
import MkReactionsViewerDetails from '@/components/MkReactionsViewer.details.vue';
import MkRippleEffect from '@/components/MkRippleEffect.vue';
import { notePage } from '@@/js/note.js';
import { normalizeReactionForCompare } from '@@/js/emoji-name.js';
import type { DI as DIType } from '@/di.js';
import type { ExtractInjectedType } from '@/types/misc.js';
import type { MenuItem } from '@/types/menu.js';
import type { WordMuteResult } from '@/utility/check-word-mute.js';

export interface UseNoteProps {
	note: Misskey.entities.Note;
	pinned?: boolean;
	mock?: boolean;
	withHardMute?: boolean;
}

export interface UseNoteElements {
	rootEl?: Ref<HTMLElement | null>;
	menuButton?: Ref<HTMLElement | null>;
	renoteButton?: Ref<HTMLElement | null>;
	renoteTime?: Ref<HTMLElement | null>;
	reactButton?: Ref<HTMLElement | null>;
	heartReactButton?: Ref<HTMLElement | null>;
	clipButton?: Ref<HTMLElement | null>;
}

export interface UseNoteOptions {
	inTimeline?: boolean;
	tl_withSensitive?: Ref<boolean>;
	inChannel?: ExtractInjectedType<typeof DIType['inChannel']>;
	currentClip?: Ref<Misskey.entities.Clip | null> | null;
	currentAntenna?: Ref<Misskey.entities.Antenna | null> | null;
}

export function checkNoteWordMute(
	noteToCheck: Misskey.entities.Note,
	user: typeof $i,
	mutedWords: Array<string | string[]> | null,
): WordMuteResult {
	if (mutedWords != null) {
		const result = checkWordMute(noteToCheck, user, mutedWords);
		if (Array.isArray(result)) return result;

		const replyResult = noteToCheck.reply && checkWordMute(noteToCheck.reply, user, mutedWords);
		if (Array.isArray(replyResult)) return replyResult;

		const renoteResult = noteToCheck.renote && checkWordMute(noteToCheck.renote, user, mutedWords);
		if (Array.isArray(renoteResult)) return renoteResult;
	}

	return false;
}

export function checkBuiltinSoftMute(
	noteToCheck: Misskey.entities.Note,
	checkForSensitiveMedia: boolean,
): 'sensitiveMute' | false {
	if (checkForSensitiveMedia && noteToCheck.files?.some((v) => v.isSensitive)) {
		return 'sensitiveMute' as never;
	}

	return false;
}

/** MkNote, MkNoteDetailedの共通ロジック */
export function useNote(
	props: UseNoteProps,
	els: UseNoteElements = {},
	options: UseNoteOptions = {},
) {
	const inTimeline = options.inTimeline ?? false;
	const tl_withSensitive = options.tl_withSensitive ?? ref(true);
	const inChannel = options.inChannel ?? null;
	const currentClip = options.currentClip ?? null;
	const currentAntenna = options.currentAntenna ?? null;

	// プラグインの割り込み処理
	let rawNote = normalizeNote(deepClone(props.note));
	let hideByPlugin = false;
	const noteViewInterruptors = getPluginHandlers('note_view_interruptor');

	if (noteViewInterruptors.length > 0) {
		let result: Misskey.entities.Note | null = deepClone(rawNote);
		for (const interruptor of noteViewInterruptors) {
			try {
				result = interruptor.handler(result!) as Misskey.entities.Note | null;

				// nullになった場合（非表示）はこれ以上やることがないのでループを抜ける
				if (result == null) {
					break;
				}
			} catch (err) {
				console.error(err);
			}
		}
		if (result == null) {
			hideByPlugin = true;
		} else {
			rawNote = normalizeNote(result);
		}
	}

	// 基本状態
	const isRenote = Misskey.note.isPureRenote(rawNote);
	const appearNote = normalizeNote(getAppearNote(rawNote) ?? rawNote);

	// 閲覧済みリノートの記録
	const { has: isViewedRenote } = useViewedRenotes();

	// キャプチャ（ストリーム購読）
	const { $note: $appearNote, subscribe: subscribeManuallyToNoteCapture } = useNoteCapture({
		note: appearNote,
		parentNote: rawNote,
		mock: props.mock,
	});

	// 各種フラグ状態
	const showContent = ref(false);
	const isDeleted = ref(false);
	const translating = ref(false);
	const translation = ref<Misskey.entities.NotesTranslateResponse | null>(null);

	// ミュート判定
	// mutedはミュート解除の操作で書き換わるのでrefだが、hardMutedは解除できないのでリアクティブにしない
	const initialAiTlFilterMute = $i ? getAiTlFilterVerdictForNote(appearNote) : false;
	const muted = ref<WordMuteResult | 'sensitiveMute' | AiTlFilterVerdict>(
		$i ? checkNoteWordMute(appearNote, $i, $i.mutedWords) || checkBuiltinSoftMute(appearNote, inTimeline && !tl_withSensitive.value) || initialAiTlFilterMute : false,
	);
	const hardMuted = props.withHardMute && $i ? checkNoteWordMute(appearNote, $i, $i.hardMutedWords) : false;
	const aiTlFilterMuted = computed(() => isAiTlFilterVerdict(muted.value) ? muted.value : null);

	// LLM判定はノート表示後に届く。既にワードミュート等で畳まれていない場合だけ後から畳む
	watch(() => getAiTlFilterVerdictForNote(appearNote), (verdict) => {
		if (verdict && muted.value === false) {
			muted.value = verdict;
		} else if (!verdict && isAiTlFilterVerdict(muted.value)) {
			muted.value = false;
		}
	});

	// 導出値
	// rawNote / appearNote / $i.id / prefer.s は変化しないので一度だけ計算する
	const isMyRenote = $i != null && ($i.id === rawNote.userId);
	const parsed = appearNote.text ? mfm.parse(appearNote.text) : null;
	const urls = parsed ? extractUrlFromMfm(parsed).filter((url) => appearNote.renote?.url !== url && appearNote.renote?.uri !== url) : null;
	const isLong = shouldCollapsed(appearNote, urls ?? []);
	const collapsed = ref(appearNote.cw == null && isLong);
	const canRenote = canRenoteNote(appearNote, $i?.id);
	const showTicker = (prefer.s.instanceTicker === 'always') || (prefer.s.instanceTicker === 'remote' && appearNote.user.instance);
	// 閲覧済みリノートは collapseRenotes とは独立した設定なので、collapseRenotes が OFF でも折りたたむ
	const renoteCollapsed = ref(isRenote && (
		(prefer.s.collapseRenotes && (($i && ($i.id === rawNote.userId || $i.id === appearNote.userId)) || ($appearNote.myReaction != null))) ||
		isViewedRenote(appearNote.id)
	));

	const pleaseLoginContext: OpenOnRemoteOptions = {
		type: 'lookup',
		url: `https://${host}/notes/${appearNote.id}`,
	};

	// グローバルイベントの監視
	useGlobalEvent('noteDeleted', (noteId) => {
		if (noteId === rawNote.id || noteId === appearNote.id) {
			isDeleted.value = true;
		}
	});

	// ツールチップのセットアップ (Mockでない場合のみ)
	if (!props.mock) {
		if (els.renoteButton != null) {
			useTooltip(els.renoteButton, async (showing) => {
				const renotes = await misskeyApi('notes/renotes', {
					noteId: appearNote.id,
					limit: 11,
				});
				const users = renotes.map(x => x.user);
				if (users.length < 1 || els.renoteButton!.value == null) return;
				const { dispose } = os.popup(MkUsersTooltip, {
					showing,
					users,
					count: appearNote.renoteCount,
					anchorElement: els.renoteButton!.value,
				}, {
					closed: () => dispose(),
				});
			});
		}

		if (appearNote.reactionAcceptance === 'likeOnly' && els.reactButton != null) {
			useTooltip(els.reactButton, async (showing) => {
				const reactions = !prefer.s.hideReactionUsers ? await misskeyApi('notes/reactions', {
					noteId: appearNote.id,
					limit: 10,
				}) : [];
				const users = reactions.map(x => x.user);
				if (users.length < 1 || els.reactButton!.value == null) return;
				const { dispose } = os.popup(MkReactionsViewerDetails, {
					showing,
					reaction: '❤️',
					users,
					count: $appearNote.reactionCount,
					anchorElement: els.reactButton!.value,
				}, {
					closed: () => dispose(),
				});
			});
		}
	}

	// 共通アクション関数群
	async function renote() {
		if (props.mock) return;
		const isLoggedIn = await pleaseLogin({ openOnRemote: pleaseLoginContext });
		if (!isLoggedIn) return;
		showMovedDialog();
		if (els.renoteButton == null) return;

		const quoteFooterActionEnabled = getEffectiveNoteFooterActions(prefer.s.noteFooterActions, prefer.s.showClipButtonInNoteFooter).includes('quote');
		if (prefer.s.directRenote && quoteFooterActionEnabled) {
			performDefaultRenote({
				note: rawNote,
				renoteButton: els.renoteButton,
				mock: props.mock,
			});
		} else {
			const { menu } = getRenoteMenu({
				note: rawNote,
				renoteButton: els.renoteButton,
				mock: props.mock,
			});
			os.popupMenu(menu, els.renoteButton.value);
		}
		subscribeManuallyToNoteCapture();
	}

	async function reply() {
		if (props.mock) return;
		const isLoggedIn = await pleaseLogin({ openOnRemote: pleaseLoginContext });
		if (!isLoggedIn) return;
		os.post({
			reply: appearNote,
			channel: appearNote.channel,
		}).then(() => {
			focus();
		});
	}

	async function react(customCallback?: (reaction: string) => void) {
		const isLoggedIn = await pleaseLogin({ openOnRemote: pleaseLoginContext });
		if (!isLoggedIn) return;
		showMovedDialog();

		if (appearNote.reactionAcceptance === 'likeOnly') {
			sound.playMisskeySfx('reaction');
			if (props.mock) return;
			misskeyApi('notes/reactions/create', {
				noteId: appearNote.id,
				reaction: '❤️',
			}).then(() => {
				noteEvents.emit(`reacted:${appearNote.id}`, { userId: $i!.id, reaction: '❤️' });
			});
			if (els.reactButton != null && els.reactButton.value != null && prefer.s.animation) {
				const rect = els.reactButton.value.getBoundingClientRect();
				const { dispose } = os.popup(MkRippleEffect, {
					x: rect.left + (els.reactButton.value.offsetWidth / 2),
					y: rect.top + (els.reactButton.value.offsetHeight / 2),
				}, {
					end: () => dispose(),
				});
			}
		} else {
			blur();
			reactionPicker.show(els.reactButton?.value ?? null, rawNote, async (reaction) => {
				if (prefer.s.confirmOnReact) {
					const confirm = await os.confirm({
						type: 'question',
						text: i18n.tsx.reactAreYouSure({ emoji: reaction.replace('@.', '') }),
					});
					if (confirm.canceled) return;
				}
				sound.playMisskeySfx('reaction');
				if (props.mock) {
					if (customCallback) customCallback(reaction);
					return;
				}
				misskeyApi('notes/reactions/create', {
					noteId: appearNote.id,
					reaction: reaction,
				}).then(() => {
					noteEvents.emit(`reacted:${appearNote.id}`, { userId: $i!.id, reaction: reaction });
				});
				if (appearNote.text && appearNote.text.length > 100 && (Date.now() - new Date(appearNote.createdAt).getTime() < 1000 * 3)) {
					claimAchievement('reactWithoutRead');
				}
			}, () => { focus(); });
		}
	}

	// クイックいいね (selectReaction を使用する heart ボタン)
	async function heartReact(customMockCallback?: (reaction: string) => void) {
		const isLoggedIn = await pleaseLogin({ openOnRemote: pleaseLoginContext });
		if (!isLoggedIn) return;
		showMovedDialog();

		if (prefer.s.enableLikeConfirm) {
			const confirm = await os.confirm({
				type: 'info',
				text: i18n.ts.likeConfirm,
			});
			if (confirm.canceled) return;
		}

		sound.playMisskeySfx('reaction');

		if (props.mock) {
			if (customMockCallback) customMockCallback(prefer.s.selectReaction);
			return;
		}

		misskeyApi('notes/reactions/create', {
			noteId: appearNote.id,
			reaction: prefer.s.selectReaction,
		}).then(() => {
			noteEvents.emit(`reacted:${appearNote.id}`, {
				userId: $i!.id,
				reaction: prefer.s.selectReaction,
			});
		});

		if (appearNote.text && appearNote.text.length > 100 && (Date.now() - new Date(appearNote.createdAt).getTime() < 1000 * 3)) {
			claimAchievement('reactWithoutRead');
		}

		const el = els.heartReactButton?.value;
		if (el != null && prefer.s.animation) {
			const rect = el.getBoundingClientRect();
			const x = rect.left + (el.offsetWidth / 2);
			const y = rect.top + (el.offsetHeight / 2);
			const { dispose } = os.popup(MkRippleEffect, { x, y }, {
				end: () => dispose(),
			});
		}
	}

	async function reactViaMfmEmoji(reaction: string) {
		if (props.mock) return;
		const isLoggedIn = await pleaseLogin({ openOnRemote: pleaseLoginContext });
		if (!isLoggedIn) return;
		showMovedDialog();
		sound.playMisskeySfx('reaction');
		misskeyApi('notes/reactions/create', {
			noteId: appearNote.id,
			reaction: reaction,
		}).then(() => {
			noteEvents.emit(`reacted:${appearNote.id}`, {
				userId: $i!.id,
				reaction: reaction,
			});
		});
	}

	function undoReact(reaction?: string): void {
		const oldReaction = reaction ?? $appearNote.myReaction;
		if (!oldReaction) return;
		if (props.mock) return;
		misskeyApi('notes/reactions/delete', { noteId: appearNote.id, reaction: oldReaction }).then(() => {
			noteEvents.emit(`unreacted:${appearNote.id}`, { userId: $i!.id, reaction: oldReaction });
		});
	}

	function toggleReact(customMockCallback?: (reaction: string) => void) {
		const myReactions = $appearNote.myReactions ?? [];
		if (appearNote.reactionAcceptance === 'likeOnly' && myReactions.length === 1) {
			if (props.mock && customMockCallback) {
				customMockCallback(myReactions[0]);
			} else {
				undoReact(myReactions[0]);
			}
		} else {
			react(customMockCallback);
		}
	}

	function toggleHeartReact(customMockCallback?: (reaction: string) => void) {
		const myReactions = $appearNote.myReactions ?? [];
		// 件数ではなくクイックいいねで使う絵文字が既に付いているかで分岐する。
		// 付いていればそのリアクションだけを取り消し、付いていなければ追加する
		// likeOnly のノートではどの絵文字も ❤ に変換されて保存されるため、❤ を照合する
		const selectReaction = appearNote.reactionAcceptance === 'likeOnly' ? '❤' : prefer.s.selectReaction;
		const target = normalizeReactionForCompare(selectReaction);
		const matched = myReactions.find(myReaction => normalizeReactionForCompare(myReaction) === target);
		if (matched != null) {
			if (props.mock && customMockCallback) {
				customMockCallback(matched);
			} else {
				undoReact(matched);
			}
		} else {
			heartReact(customMockCallback);
		}
	}

	function onContextmenu(ev: PointerEvent): void {
		if (props.mock) return;
		if (ev.target && isLink(ev.target as HTMLElement)) return;
		if (window.getSelection()?.toString() !== '') return;

		if (prefer.s.useReactionPickerForContextMenu) {
			ev.preventDefault();
			react();
		} else {
			const { menu, cleanup } = getNoteMenu({
				note: rawNote,
				translating,
				translation,
				currentClip: currentClip?.value,
				currentAntenna: currentAntenna?.value ?? undefined,
			});
			os.contextMenu(menu, ev).then(focus).finally(cleanup);
		}
	}

	function showMenu(): void {
		if (props.mock || els.menuButton == null) return;
		const { menu, cleanup } = getNoteMenu({
			note: rawNote,
			translating,
			translation,
			currentClip: currentClip?.value,
			currentAntenna: currentAntenna?.value ?? undefined,
		});
		os.popupMenu(menu, els.menuButton.value).then(focus).finally(cleanup);
	}

	async function clip(): Promise<void> {
		if (props.mock) return;
		const activeClip = currentClip?.value;
		if (activeClip != null && $i != null && activeClip.userId === $i.id) {
			await os.apiWithDialog('clips/remove-note', { clipId: activeClip.id, noteId: appearNote.id });
			updateCachedClipNotesCount(activeClip.id, -1);
			globalEvents.emit('noteRemovedFromClip', activeClip.id, appearNote.id);
			focus();
			return;
		}
		os.popupMenu(await getNoteClipMenu({
			note: rawNote,
			currentClip: currentClip?.value,
		}), els.clipButton?.value).then(focus);
	}

	async function runFooterMenuAction(action: string, ev: MouseEvent): Promise<void> {
		if (props.mock) return;
		await runNoteFooterMenuAction({
			note: rawNote,
			translating,
			translation,
			currentClip: currentClip?.value,
			currentAntenna: currentAntenna?.value ?? undefined,
		}, action, ev);
	}

	async function showRenoteMenu() {
		if (props.mock) return;
		const isLoggedIn = await pleaseLogin({ openOnRemote: pleaseLoginContext });
		if (!isLoggedIn) return;

		const getUnrenote = () => ({
			text: i18n.ts.unrenote,
			icon: 'ti ti-trash',
			danger: true,
			action: () => {
				misskeyApi('notes/delete', { noteId: rawNote.id }).then(() => { globalEvents.emit('noteDeleted', rawNote.id); });
			},
		});

		const menuItems: MenuItem[] = [{
			type: 'link',
			text: i18n.ts.renoteDetails,
			icon: 'ti ti-info-circle',
			to: notePage(rawNote),
		}];

		if (props.note.channelId != null && (inChannel == null || props.note.channelId !== inChannel.value)) {
			menuItems.push({
				type: 'link',
				text: i18n.ts.viewRenotedChannel,
				icon: 'ti ti-device-tv',
				to: `/channels/${props.note.channelId}`,
			});
		}

		menuItems.push(getCopyNoteLinkMenu(rawNote, i18n.ts.copyLinkRenote));
		menuItems.push({ type: 'divider' });

		if (isMyRenote) {
			menuItems.push(getUnrenote());
			os.popupMenu(menuItems, els.renoteTime?.value);
		} else {
			menuItems.push(getAbuseNoteMenu(rawNote, i18n.ts.reportAbuseRenote));
			if ($i?.isModerator || $i?.isAdmin) {
				menuItems.push(getUnrenote());
			}

			os.popupMenu(menuItems, els.renoteTime?.value);
		}
	}

	// フォーカス制御
	function focus() { els.rootEl?.value?.focus(); }

	function blur() { els.rootEl?.value?.blur(); }

	return {
		// 状態・データ
		note: rawNote,
		appearNote,
		$appearNote,
		hideByPlugin,
		isRenote,
		showContent,
		isDeleted,
		translating,
		translation,
		muted,
		hardMuted,
		aiTlFilterMuted,
		collapsed,
		renoteCollapsed,

		// 導出値
		isMyRenote,
		parsed,
		urls,
		isLong,
		showTicker,
		canRenote,
		pleaseLoginContext,

		// アクション関数
		renote,
		reply,
		react,
		heartReact,
		reactViaMfmEmoji,
		toggleReact,
		toggleHeartReact,
		onContextmenu,
		showMenu,
		clip,
		runFooterMenuAction,
		showRenoteMenu,
		focus,
		blur,
	};
}
