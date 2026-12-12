/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { url } from '@@/js/config.js';
import { claimAchievement } from './achievements.js';
import { directQuote } from './direct-quote.js';
import type { Ref, ShallowRef } from 'vue';
import type { MenuButton, MenuItem, MenuParent } from '@/types/menu.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { instance } from '@/instance.js';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { copyToClipboard } from '@/utility/copy-to-clipboard.js';
import { store } from '@/store.js';
import { miLocalStorage } from '@/local-storage.js';
import { getUserMenu } from '@/utility/get-user-menu.js';
import { clipsCache, favoritedChannelsCache, updateCachedClipNotesCount } from '@/cache.js';
import MkRippleEffect from '@/components/MkRippleEffect.vue';
import { isSupportShare } from '@/utility/navigator.js';
import { getAppearNote } from '@/utility/get-appear-note.js';
import { genEmbedCode } from '@/utility/get-embed-code.js';
import { showNoteSummary } from '@/utility/tempura-script/note-summarization.js';
import { getTranslatableNoteText, llmTranslationSourceLang, translateNoteWithLlm } from '@/utility/tempura-script/note-translation.js';
import { displayLlmError } from '@/utils/errorHandler.js';
import { prefer } from '@/preferences.js';
import { getPluginHandlers } from '@/plugin.js';
import { globalEvents } from '@/events.js';
import { canRenoteNote } from '@/utility/note-footer.js';

const isInBrowserTranslationAvailable = (
	'LanguageDetector' in window &&
	'Translator' in window
);

export async function getNoteClipMenu(props: {
	note: Misskey.entities.Note;
	currentClip?: Misskey.entities.Clip | null;
}) {
	function getClipName(clip: Misskey.entities.Clip) {
		if ($i && clip.userId === $i.id && clip.notesCount != null) {
			return `${clip.name} (${clip.notesCount}/${$i.policies.noteEachClipsLimit})`;
		} else {
			return clip.name;
		}
	}

	const appearNote = getAppearNote(props.note) ?? props.note;

	const clips = await clipsCache.fetch();
	const containingClips = await misskeyApi('notes/clips', { noteId: appearNote.id }).catch(() => [] as Misskey.entities.Clip[]);
	const containingClipIds = new Set(containingClips.map(clip => clip.id));

	const menu: MenuItem[] = [...clips.map(clip => {
		const isClipped = containingClipIds.has(clip.id);
		return {
			text: isClipped ? `${getClipName(clip)} (${i18n.ts.unclip})` : getClipName(clip),
			icon: isClipped ? 'ti ti-backspace' : 'ti ti-paperclip',
			action: () => {
				if (isClipped) {
					os.apiWithDialog('clips/remove-note', { clipId: clip.id, noteId: appearNote.id }).then(() => {
						updateCachedClipNotesCount(clip.id, -1);
						globalEvents.emit('noteRemovedFromClip', clip.id, appearNote.id);
					});
					return;
				}

				claimAchievement('noteClipped1');
				os.promiseDialog(
					misskeyApi('clips/add-note', { clipId: clip.id, noteId: appearNote.id }),
					null,
					async (err) => {
						if (err.id === '734806c4-542c-463a-9311-15c512803965') {
							const confirm = await os.confirm({
								type: 'warning',
								text: i18n.tsx.confirmToUnclipAlreadyClippedNote({ name: clip.name }),
							});
							if (!confirm.canceled) {
								os.apiWithDialog('clips/remove-note', { clipId: clip.id, noteId: appearNote.id }).then(() => {
									updateCachedClipNotesCount(clip.id, -1);
									globalEvents.emit('noteRemovedFromClip', clip.id, appearNote.id);
								});
							}
						} else if (err.id === 'f0dba960-ff73-4615-8df4-d6ac5d9dc118') {
							os.alert({
								type: 'error',
								text: i18n.ts.clipNoteLimitExceeded,
							});
						} else {
							os.alert({
								type: 'error',
								text: err.message + '\n' + err.id,
							});
						}
					},
				).then(() => {
					updateCachedClipNotesCount(clip.id, 1);
				});
			},
		};
	}), { type: 'divider' }, {
		icon: 'ti ti-plus',
		text: i18n.ts.createNew,
		action: async () => {
			const { canceled, result } = await os.form(i18n.ts.createNewClip, {
				name: {
					type: 'string',
					default: null as string | null,
					label: i18n.ts.name,
				},
				description: {
					type: 'string',
					required: false,
					default: null,
					multiline: true,
					label: i18n.ts.description,
				},
				isPublic: {
					type: 'boolean',
					label: i18n.ts.public,
					default: false,
				},
			});
			if (canceled) return;

			const clip = await os.apiWithDialog('clips/create', result);

			clipsCache.delete();

			claimAchievement('noteClipped1');
			os.apiWithDialog('clips/add-note', { clipId: clip.id, noteId: appearNote.id });
		},
	}];

	return menu;
}

export function getAbuseNoteMenu(note: Misskey.entities.Note, text: string): MenuItem {
	return {
		noteFooterAction: 'reportAbuse',
		icon: 'ti ti-exclamation-circle',
		text,
		action: async (): Promise<void> => {
			const localUrl = `${url}/notes/${note.id}`;
			let noteInfo = '';
			if (note.url ?? note.uri != null) noteInfo = `Note: ${note.url ?? note.uri}\n`;
			noteInfo += `Local Note: ${localUrl}\n`;
			const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkAbuseReportWindow.vue').then(x => x.default), {
				user: note.user,
				initialComment: `${noteInfo}-----\n`,
			}, {
				closed: () => dispose(),
			});
		},
	};
}

export function getCopyNoteLinkMenu(note: Misskey.entities.Note, text: string): MenuItem {
	return {
		noteFooterAction: 'copyLink',
		icon: 'ti ti-link',
		text,
		action: (): void => {
			copyToClipboard(`${url}/notes/${note.id}`);
		},
	};
}

function getNoteEmbedCodeMenu(note: Misskey.entities.Note, text: string): MenuItem | undefined {
	if (note.url != null || note.uri != null) return undefined;
	if (['specified', 'followers'].includes(note.visibility)) return undefined;

	return {
		noteFooterAction: 'embed',
		icon: 'ti ti-code',
		text,
		action: (): void => {
			genEmbedCode('notes', note.id);
		},
	};
}

export function getNoteMenu(props: {
	note: Misskey.entities.Note;
	translation: Ref<Misskey.entities.NotesTranslateResponse | null>;
	translating: Ref<boolean>;
	currentClip?: Misskey.entities.Clip | null;
	currentAntenna?: Misskey.entities.Antenna | null;
	includeStateDependentItems?: boolean;
}) {
	const appearNote = getAppearNote(props.note) ?? props.note;
	const link = appearNote.url ?? appearNote.uri;

	const cleanups = [] as (() => void)[];

	function del(): void {
		os.confirm({
			type: 'warning',
			text: i18n.ts.noteDeleteConfirm,
		}).then(({ canceled }) => {
			if (canceled) return;
			if ($i == null) return;

			misskeyApi('notes/delete', {
				noteId: appearNote.id,
			}).then(() => {
				globalEvents.emit('noteDeleted', appearNote.id);
			});

			if ($i && Date.now() - new Date(appearNote.createdAt).getTime() < 1000 * 60 && appearNote.userId === $i.id) {
				claimAchievement('noteDeletedWithin1min');
			}
		});
	}

	function delEdit(): void {
		os.confirm({
			type: 'warning',
			text: i18n.ts.deleteAndEditConfirm,
		}).then(({ canceled }) => {
			if (canceled) return;
			if ($i == null) return;

			misskeyApi('notes/delete', {
				noteId: appearNote.id,
			}).then(() => {
				globalEvents.emit('noteDeleted', appearNote.id);
			});

			os.post({ initialNote: appearNote, renote: appearNote.renote, reply: appearNote.reply, channel: appearNote.channel });

			if ($i && Date.now() - new Date(appearNote.createdAt).getTime() < 1000 * 60 && appearNote.userId === $i.id) {
				claimAchievement('noteDeletedWithin1min');
			}
		});
	}

	function deleteWithFiles(): void {
		os.confirm({
			type: 'warning',
			text: i18n.ts.deleteWithFilesConfirm,
		}).then(async ({ canceled }) => {
			if (canceled) return;

			await misskeyApi('notes/delete', {
				noteId: appearNote.id,
			});
			globalEvents.emit('noteDeleted', appearNote.id);

			if (appearNote.files && appearNote.files.length > 0) {
				await Promise.all(
					appearNote.files.map(file =>
						misskeyApi('drive/files/delete', {
							fileId: file.id,
						}),
					),
				);
			}

				if (Date.now() - new Date(appearNote.createdAt).getTime() < 1000 * 60 && $i && appearNote.userId === $i.id) {
					claimAchievement('noteDeletedWithin1min');
				}
		});
	}

	function makePrivate(): void {
		os.confirm({
			type: 'warning',
			text: `${i18n.ts._makePrivate.description} ${i18n.ts._makePrivate.confirm}`,
		}).then(({ canceled }) => {
			if (canceled) return;

			misskeyApi('notes/make-private', {
				noteId: appearNote.id,
			});
		});
	}

	function toggleFavorite(favorite: boolean): Promise<unknown> {
		claimAchievement('noteFavorited1');
		return os.apiWithDialog(favorite ? 'notes/favorites/create' : 'notes/favorites/delete', {
			noteId: appearNote.id,
		}).then(() => {
			globalEvents.emit('noteFavoriteChanged', appearNote.id, favorite);
		});
	}

	function toggleThreadMute(mute: boolean): Promise<unknown> {
		return os.apiWithDialog(mute ? 'notes/thread-muting/create' : 'notes/thread-muting/delete', {
			noteId: appearNote.id,
		}).then(() => {
			globalEvents.emit('noteThreadMuteChanged', appearNote.id, mute);
		});
	}

	function copyContent(): void {
		copyToClipboard(appearNote.text);
	}

	function togglePin(pin: boolean): void {
		os.apiWithDialog(pin ? 'i/pin' : 'i/unpin', {
			noteId: appearNote.id,
		}, undefined, {
			'72dab508-c64d-498f-8740-a8eec1ba385a': {
				text: i18n.ts.pinLimitExceeded,
			},
		});
	}

	async function unclip(): Promise<void> {
		if (!props.currentClip) return;
		os.apiWithDialog('clips/remove-note', { clipId: props.currentClip.id, noteId: appearNote.id }).then(() => {
			updateCachedClipNotesCount(props.currentClip!.id, -1);
			globalEvents.emit('noteRemovedFromClip', props.currentClip!.id, appearNote.id);
		});
	}

	async function removeFromAntenna(): Promise<void> {
		if (!props.currentAntenna) return;

		const { canceled } = await os.confirm({
			type: 'warning',
			text: i18n.tsx.removeNoteFromAntennaConfirm({ name: props.currentAntenna.name }),
		});
		if (canceled) return;

		await os.apiWithDialog('antennas/remove-note', { antennaId: props.currentAntenna.id, noteId: appearNote.id });
		globalEvents.emit('noteRemovedFromAntenna', props.currentAntenna.id, appearNote.id);
	}

	async function _promote(): Promise<void> {
		const { canceled, result: days } = await os.inputNumber({
			title: i18n.ts.numberOfDays,
		});

		if (canceled || days == null) return;

		os.apiWithDialog('admin/promo/create', {
			noteId: appearNote.id,
			expiresAt: Date.now() + (86400000 * days),
		});
	}

	function share(): void {
		navigator.share({
			title: i18n.tsx.noteOf({ user: appearNote.user.name ?? appearNote.user.username }),
			text: appearNote.text ?? '',
			url: `${url}/notes/${appearNote.id}`,
		});
	}

	function openDetail(): void {
		os.pageWindow(`/notes/${appearNote.id}`);
	}

	async function translateWithLlm(): Promise<void> {
		if (props.translating.value) return;
		if (props.translation.value?.sourceLang === llmTranslationSourceLang) return;

		props.translating.value = true;
		try {
			props.translation.value = await translateNoteWithLlm(appearNote);
		} catch (error: any) {
			console.error('LLM translation error:', error);
			displayLlmError(error, i18n.ts._llm._error.noteTranslation);
		} finally {
			props.translating.value = false;
		}
	}

	async function translate(): Promise<void> {
		if (props.translation.value != null) return;

		let text = appearNote.text ?? '';
		if (appearNote.cw != null) {
			text = `${appearNote.cw}\n-----\n${text}`;
		}

		if (prefer.s['experimental.enableWebTranslatorApi'] && isInBrowserTranslationAvailable && text.trim() !== '') {
			props.translating.value = true;
			try {
				// @ts-expect-error 実験的なAPIなので型定義がない
				const detector = await LanguageDetector.create();
				const langResult = await detector.detect(text);
				let localStorageLang = miLocalStorage.getItem('lang');
				if (localStorageLang != null) {
					localStorageLang = localStorageLang.split('-')[0];
				}

				// 翻訳元と翻訳先の言語が同じ場合はTranslatorがthrowするのでそのまま返す
				if (langResult[0]?.detectedLanguage === localStorageLang || langResult[0]?.detectedLanguage === navigator.language) {
					props.translation.value = {
						sourceLang: langResult[0]?.detectedLanguage ?? 'unknown',
						text: text,
					};
					return;
				}

				// @ts-expect-error 実験的なAPIなので型定義がない
				const translator = await Translator.create({
					sourceLanguage: langResult[0]?.detectedLanguage,
					targetLanguage: localStorageLang ?? navigator.language,
				});
				const translated = await translator.translate(text);
				props.translation.value = {
					sourceLang: langResult[0]?.detectedLanguage ?? 'unknown',
					text: translated,
				};
			} finally {
				props.translating.value = false;
			}
		} else if ($i?.policies.canUseTranslator && instance.translatorAvailable) {
			props.translating.value = true;
			const res = await misskeyApi('notes/translate', {
				noteId: appearNote.id,
				targetLang: miLocalStorage.getItem('lang') ?? navigator.language,
			});
			props.translating.value = false;
			props.translation.value = res;
		}
	}

	const menuItems: MenuItem[] = [];

	if ($i) {
		const includeStateDependentItems = props.includeStateDependentItems ?? true;
		const statePromise = includeStateDependentItems ? misskeyApi('notes/state', {
			noteId: appearNote.id,
		}) : null;

		if (props.currentClip?.userId === $i.id) {
			menuItems.push({
				noteFooterAction: 'unclip',
				icon: 'ti ti-backspace',
				text: i18n.ts.unclip,
				danger: true,
				action: unclip,
			}, { type: 'divider' });
		}

		menuItems.push({
			noteFooterAction: 'details',
			icon: 'ti ti-info-circle',
			text: i18n.ts.details,
			action: openDetail,
		}, ...(prefer.s.directRenote && canRenoteNote(appearNote, $i.id) ? [{
			noteFooterAction: 'quote',
			icon: 'ti ti-quote',
			text: i18n.ts.quote,
			action: () => {
				directQuote({ note: appearNote });
			},
		}] as MenuItem[] : []), {
			noteFooterAction: 'copyContent',
			icon: 'ti ti-copy',
			text: i18n.ts.copyContent,
			action: copyContent,
		}, getCopyNoteLinkMenu(appearNote, i18n.ts.copyLink));

		if (link) {
			menuItems.push({
				noteFooterAction: 'copyRemoteLink',
				icon: 'ti ti-link',
				text: i18n.ts.copyRemoteLink,
				action: () => {
					copyToClipboard(link);
				},
			}, {
				noteFooterAction: 'showOnRemote',
				icon: 'ti ti-external-link',
				text: i18n.ts.showOnRemote,
				action: () => {
					window.open(link, '_blank', 'noopener');
				},
			});
		} else {
			const embedMenu = getNoteEmbedCodeMenu(appearNote, i18n.ts.embed);
			if (embedMenu != null) {
				menuItems.push(embedMenu);
			}
		}

		if (isSupportShare()) {
			menuItems.push({
				noteFooterAction: 'share',
				icon: 'ti ti-share',
				text: i18n.ts.share,
				action: share,
			});
		}

		if ((prefer.s['experimental.enableWebTranslatorApi'] && isInBrowserTranslationAvailable) || ($i.policies.canUseTranslator && instance.translatorAvailable)) {
			menuItems.push({
				noteFooterAction: 'translate',
				icon: 'ti ti-language-hiragana',
				text: i18n.ts.translate,
				action: translate,
			});
		}

		if (($i.policies.canUseGeminiLLMAPI || prefer.s.openaiToken) && getTranslatableNoteText(appearNote).trim() !== '') {
			menuItems.push({
				noteFooterAction: 'llmTranslateNote',
				icon: 'ti ti-language',
				text: i18n.ts._llm.translateNote,
				action: translateWithLlm,
			});
		}

		if ($i.policies.canUseGeminiLLMAPI || prefer.s.openaiToken) {
			menuItems.push({
				noteFooterAction: 'summarizeNote',
				icon: 'ti ti-file-text',
				text: i18n.ts._llm.summarizeNote,
				action: async () => {
					await showNoteSummary(appearNote);
				},
			});
		}

		if (statePromise != null) {
			menuItems.push({ type: 'divider' });

			menuItems.push(statePromise.then(state => state.isFavorited ? {
				noteFooterAction: 'favorite',
				icon: 'ti ti-star-off',
				text: i18n.ts.unfavorite,
				action: () => toggleFavorite(false),
			} : {
				noteFooterAction: 'favorite',
				icon: 'ti ti-star',
				text: i18n.ts.favorite,
				action: () => toggleFavorite(true),
			}));
		}

		menuItems.push({
			type: 'parent',
			noteFooterAction: 'clip',
			icon: 'ti ti-paperclip',
			text: i18n.ts.clip,
			children: () => getNoteClipMenu(props),
		});

		if (statePromise != null) {
			menuItems.push(statePromise.then(state => state.isMutedThread ? {
				noteFooterAction: 'muteThread',
				icon: 'ti ti-message-off',
				text: i18n.ts.unmuteThread,
				action: () => toggleThreadMute(false),
			} : {
				noteFooterAction: 'muteThread',
				icon: 'ti ti-message-off',
				text: i18n.ts.muteThread,
				action: () => toggleThreadMute(true),
			}));
		}

		if (appearNote.userId === $i.id) {
			if (($i.pinnedNoteIds ?? []).includes(appearNote.id)) {
				menuItems.push({
					noteFooterAction: 'pin',
					icon: 'ti ti-pinned-off',
					text: i18n.ts.unpin,
					action: () => togglePin(false),
				});
			} else {
				menuItems.push({
					noteFooterAction: 'pin',
					icon: 'ti ti-pin',
					text: i18n.ts.pin,
					action: () => togglePin(true),
				});
			}
		}

		menuItems.push({
			type: 'parent',
			noteFooterAction: 'user',
			icon: 'ti ti-user',
			text: i18n.ts.user,
			children: async () => {
				const user = appearNote.userId === $i?.id ? $i : await misskeyApi('users/show', { userId: appearNote.userId });
				const { menu, cleanup } = getUserMenu(user);
				cleanups.push(cleanup);
				return menu;
			},
		});

		if (appearNote.userId !== $i.id) {
			menuItems.push({ type: 'divider' });
			menuItems.push(getAbuseNoteMenu(appearNote, i18n.ts.reportAbuse));
		}

		if (appearNote.channel && (appearNote.channel.userId === $i.id || $i.isModerator || $i.isAdmin)) {
			menuItems.push({ type: 'divider' });
			menuItems.push({
				type: 'parent',
				noteFooterAction: 'channel',
				icon: 'ti ti-device-tv',
				text: i18n.ts.channel,
				children: async () => {
					const channelChildMenu = [] as MenuItem[];

					const channel = await misskeyApi('channels/show', { channelId: appearNote.channel!.id });

					if (channel.pinnedNoteIds.includes(appearNote.id)) {
						channelChildMenu.push({
							icon: 'ti ti-pinned-off',
							text: i18n.ts.unpin,
							action: () => os.apiWithDialog('channels/update', {
								channelId: appearNote.channel!.id,
								pinnedNoteIds: channel.pinnedNoteIds.filter(id => id !== appearNote.id),
							}),
						});
					} else {
						channelChildMenu.push({
							icon: 'ti ti-pin',
							text: i18n.ts.pin,
							action: () => os.apiWithDialog('channels/update', {
								channelId: appearNote.channel!.id,
								pinnedNoteIds: [...channel.pinnedNoteIds, appearNote.id],
							}),
						});
					}
					return channelChildMenu;
				},
			});
		}

		if (appearNote.userId === $i.id || $i.isModerator || $i.isAdmin) {
			menuItems.push({ type: 'divider' });
			if (appearNote.userId === $i.id) {
				menuItems.push({
					noteFooterAction: 'deleteAndEdit',
					icon: 'ti ti-edit',
					text: i18n.ts.deleteAndEdit,
					action: delEdit,
				});
				if ($i && (($i.policies.canUseMakePrivate ?? false) || $i.isAdmin)) {
					menuItems.push({
						noteFooterAction: 'makePrivate',
						icon: 'ti ti-eye-off',
						text: i18n.ts._makePrivate.text,
						danger: true,
						action: makePrivate,
					});
				}
			}
			if (props.currentAntenna != null) {
				menuItems.push({
					noteFooterAction: 'removeFromAntenna',
					icon: 'ti ti-trash',
					text: i18n.ts.removeFromAntenna,
					danger: true,
					action: removeFromAntenna,
				});
			}
			menuItems.push({
				noteFooterAction: 'delete',
				icon: 'ti ti-trash',
				text: i18n.ts.delete,
				danger: true,
				action: del,
			});
			if (appearNote.files && appearNote.files.length > 0) {
				menuItems.push({
					noteFooterAction: 'deleteWithFiles',
					icon: 'ti ti-copy-x',
					text: i18n.ts.deleteWithFiles,
					danger: true,
					action: deleteWithFiles,
				});
			}
		} else if (props.currentAntenna != null) {
			menuItems.push({ type: 'divider' });
			menuItems.push({
				noteFooterAction: 'removeFromAntenna',
				icon: 'ti ti-trash',
				text: i18n.ts.removeFromAntenna,
				danger: true,
				action: removeFromAntenna,
			});
		}
	} else {
		menuItems.push({
			noteFooterAction: 'details',
			icon: 'ti ti-info-circle',
			text: i18n.ts.details,
			action: openDetail,
		}, {
			noteFooterAction: 'copyContent',
			icon: 'ti ti-copy',
			text: i18n.ts.copyContent,
			action: copyContent,
		}, getCopyNoteLinkMenu(appearNote, i18n.ts.copyLink));

		if (link != null) {
			menuItems.push({
				noteFooterAction: 'copyRemoteLink',
				icon: 'ti ti-link',
				text: i18n.ts.copyRemoteLink,
				action: () => {
					copyToClipboard(link);
				},
			}, {
				noteFooterAction: 'showOnRemote',
				icon: 'ti ti-external-link',
				text: i18n.ts.showOnRemote,
				action: () => {
					window.open(link, '_blank', 'noopener');
				},
			});
		} else {
			const embedMenu = getNoteEmbedCodeMenu(appearNote, i18n.ts.embed);
			if (embedMenu != null) {
				menuItems.push(embedMenu);
			}
		}
	}

	const noteActions = getPluginHandlers('note_action');
	if (noteActions.length > 0) {
		menuItems.push({ type: 'divider' });

		menuItems.push(...noteActions.map(action => ({
			icon: 'ti ti-plug',
			text: action.title,
			action: () => {
				action.handler(appearNote);
			},
		})));
	}

	if (prefer.s.devMode) {
		menuItems.push({ type: 'divider' }, {
			noteFooterAction: 'copyNoteId',
			icon: 'ti ti-hash',
			text: i18n.ts.copyNoteId,
			action: () => {
				copyToClipboard(appearNote.id);
			},
		});
	}

	const cleanup = () => {
		if (_DEV_) console.log('note menu cleanup', cleanups);
		for (const cl of cleanups) {
			cl();
		}
	};

	return {
		menu: menuItems,
		cleanup,
	};
}

export async function runNoteFooterMenuAction(props: {
	note: Misskey.entities.Note;
	translation: Ref<Misskey.entities.NotesTranslateResponse | null>;
	translating: Ref<boolean>;
	currentClip?: Misskey.entities.Clip | null;
	currentAntenna?: Misskey.entities.Antenna | null;
}, action: string, ev: MouseEvent): Promise<void> {
	const anchorElement = ev.currentTarget as HTMLElement;
	const appearNote = getAppearNote(props.note) ?? props.note;

	if (action === 'quote') {
		if (!canRenoteNote(appearNote, $i?.id)) return;
		directQuote({ note: props.note, anchorElement });
		return;
	}

	const { menu, cleanup } = getNoteMenu({
		...props,
		includeStateDependentItems: action === 'favorite' || action === 'muteThread',
	});

	try {
		const resolvingItems = menu.map(item => Promise.resolve(item).catch(() => null));
		let target: MenuButton | MenuParent | null = null;

		for (const resolvingItem of resolvingItems) {
			const item = await resolvingItem;
			const candidate = item as MenuButton | MenuParent | null;
			if (candidate != null && candidate.noteFooterAction === action && (candidate.type == null || candidate.type === 'button' || candidate.type === 'parent')) {
				target = candidate;
				break;
			}
		}
		if (target == null) return;

		if (target.type === 'parent') {
			const children = typeof target.children === 'function' ? await target.children() : target.children;
			await os.popupMenu(children, anchorElement);
		} else {
			target.action(ev as PointerEvent);
		}
	} finally {
		cleanup();
	}
}

type Visibility = (typeof Misskey.noteVisibilities)[number];

export function smallerVisibility(a: Visibility, b: Visibility): Visibility {
	if (a === 'specified' || b === 'specified') return 'specified';
	if (a === 'followers' || b === 'followers') return 'followers';
	if (a === 'home' || b === 'home') return 'home';
	if (a === 'public_non_ltl' || b === 'public_non_ltl') return 'public_non_ltl';
	// if (a === 'public' || b === 'public')
	return 'public';
}

type RenoteMenuProps = {
	note: Misskey.entities.Note;
	renoteButton: ShallowRef<HTMLElement | null | undefined>;
	mock?: boolean;
};

function rippleRenoteButton(renoteButton: ShallowRef<HTMLElement | null | undefined>): void {
	const el = renoteButton.value;
	if (el && prefer.s.animation) {
		const rect = el.getBoundingClientRect();
		const x = rect.left + (el.offsetWidth / 2);
		const y = rect.top + (el.offsetHeight / 2);
		const { dispose } = os.popup(MkRippleEffect, { x, y }, {
			end: () => dispose(),
		});
	}
}

function renoteToTimeline(props: RenoteMenuProps): void {
	const appearNote = getAppearNote(props.note) ?? props.note;
	rippleRenoteButton(props.renoteButton);

	if (!props.mock) {
		const configuredVisibility = (prefer.s.rememberNoteVisibility ? store.s.visibility : prefer.s.defaultNoteVisibility) as (typeof Misskey.noteVisibilities)[number];
		const localOnly = prefer.s.rememberNoteVisibility ? store.s.localOnly : prefer.s.defaultNoteLocalOnly;

		let visibility: (typeof Misskey.noteVisibilities)[number] = appearNote.visibility as (typeof Misskey.noteVisibilities)[number];
		visibility = smallerVisibility(visibility, configuredVisibility);
		if (appearNote.channel?.isSensitive) {
			visibility = smallerVisibility(visibility, 'home');
		}

		misskeyApi('notes/create', {
			localOnly,
			visibility,
			renoteId: appearNote.id,
		}).then((res) => {
			os.toast(i18n.ts.renoted);
			globalEvents.emit('notePosted', res.createdNote);
		});
	}
}

function renoteToCurrentChannel(props: RenoteMenuProps): void {
	const appearNote = getAppearNote(props.note) ?? props.note;
	if (appearNote.channel == null) return;
	rippleRenoteButton(props.renoteButton);

	if (!props.mock) {
		misskeyApi('notes/create', {
			renoteId: appearNote.id,
			channelId: appearNote.channelId,
		}).then((res) => {
			os.toast(i18n.ts.renoted);
			globalEvents.emit('notePosted', res.createdNote);
		});
	}
}

function renoteToOtherChannel(props: RenoteMenuProps, channel: Misskey.entities.Channel): void {
	const appearNote = getAppearNote(props.note) ?? props.note;
	rippleRenoteButton(props.renoteButton);

	if (!props.mock) {
		misskeyApi('notes/create', {
			renoteId: appearNote.id,
			channelId: channel.id,
		}).then((res) => {
			os.toast(i18n.tsx.renotedToX({ name: channel.name }));
			globalEvents.emit('notePosted', res.createdNote);
		});
	}
}

export function performDefaultRenote(props: RenoteMenuProps): void {
	const appearNote = getAppearNote(props.note) ?? props.note;
	if (appearNote.channel != null && !appearNote.channel.allowRenoteToExternal) {
		renoteToCurrentChannel(props);
	} else {
		renoteToTimeline(props);
	}
}

export function getRenoteMenu(props: RenoteMenuProps) {
	const appearNote = getAppearNote(props.note) ?? props.note;

	const channelRenoteItems: MenuItem[] = [];
	const normalRenoteItems: MenuItem[] = [];
	const normalExternalChannelRenoteItems: MenuItem[] = [];

	if (appearNote.channel) {
		channelRenoteItems.push(...[{
			text: i18n.ts.inChannelRenote,
			icon: 'ti ti-repeat',
			action: () => {
				renoteToCurrentChannel(props);
			},
		}, {
			text: i18n.ts.inChannelQuote,
			icon: 'ti ti-quote',
			action: () => {
				if (!props.mock) {
					os.post({
						renote: appearNote,
						channel: appearNote.channel,
					});
				}
			},
		}]);
	}

	if (!appearNote.channel || appearNote.channel.allowRenoteToExternal) {
		normalRenoteItems.push(...[{
			text: i18n.ts.renote,
			icon: 'ti ti-repeat',
			action: () => {
				renoteToTimeline(props);
			},
		}, ...(props.mock ? [] : [{
			text: i18n.ts.quote,
			icon: 'ti ti-quote',
			action: () => {
				os.post({
					renote: appearNote,
				});
			},
		}])]);

		normalExternalChannelRenoteItems.push({
			type: 'parent',
			icon: 'ti ti-repeat',
			text: appearNote.channel ? i18n.ts.renoteToOtherChannel : i18n.ts.renoteToChannel,
			children: async () => {
				const channels = await favoritedChannelsCache.fetch();
				return channels.filter((channel) => {
					if (!appearNote.channelId) return true;
					return channel.id !== appearNote.channelId;
				}).map((channel) => ({
					text: channel.name,
					action: () => {
						renoteToOtherChannel(props, channel);
					},
				}));
			},
		});
	}

	const renoteItems = [
		...normalRenoteItems,
		...(channelRenoteItems.length > 0 && normalRenoteItems.length > 0) ? [{ type: 'divider' }] as MenuItem[] : [],
		...channelRenoteItems,
		...(normalExternalChannelRenoteItems.length > 0 && (normalRenoteItems.length > 0 || channelRenoteItems.length > 0)) ? [{ type: 'divider' }] as MenuItem[] : [],
		...normalExternalChannelRenoteItems,
	];

	return {
		menu: renoteItems,
	};
}
