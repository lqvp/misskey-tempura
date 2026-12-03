/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { url } from '@@/js/config.js';
import { claimAchievement } from './achievements.js';
import { directQuote } from './direct-quote.js';
import type { Ref, ShallowRef } from 'vue';
import type { MenuItem } from '@/types/menu.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { instance } from '@/instance.js';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { copyToClipboard } from '@/utility/copy-to-clipboard.js';
import { store } from '@/store.js';
import { getUserMenu } from '@/utility/get-user-menu.js';
import { clipsCache, favoritedChannelsCache, updateCachedClipNotesCount } from '@/cache.js';
import MkRippleEffect from '@/components/MkRippleEffect.vue';
import { isSupportShare } from '@/utility/navigator.js';
import { getAppearNote } from '@/utility/get-appear-note.js';
import { genEmbedCode } from '@/utility/get-embed-code.js';
import { showNoteSummary } from '@/utility/tempura-script/note-summarization.js';
import { prefer } from '@/preferences.js';
import { getPluginHandlers } from '@/plugin.js';
import { globalEvents } from '@/events.js';
import {
	createCopyNoteLinkMenuItem,
	createReportAbuseMenuItem,
	isNoteMenuActionVisible,
	noteMenuActionRegistry,
} from '@/utility/note-menu-action-registry.js';
import { isNoteFooterMenuActionKey } from '@/utility/note-footer.js';
import type {
	NoteFooterMenuActionKey,
	NoteMenuActionDeps,
	NoteMenuActionRuntimeContext,
	NoteMenuActionVisibilityContext,
} from '@/utility/note-menu-action-registry.js';

const isInBrowserTranslationAvailable = (
	'LanguageDetector' in window &&
	'Translator' in window
);

type NoteMenuActionProps = {
	note: Misskey.entities.Note;
	translation: Ref<Misskey.entities.NotesTranslateResponse | null>;
	translating: Ref<boolean>;
	currentClip?: Misskey.entities.Clip | null;
	currentAntenna?: Misskey.entities.Antenna | null;
};

function createNoteMenuActionDeps(): NoteMenuActionDeps {
	return {
		os,
		copyToClipboard,
		directQuote,
		genEmbedCode,
		showNoteSummary,
	};
}

function createNoteMenuActionVisibilityContext(note: Misskey.entities.Note): NoteMenuActionVisibilityContext {
	return {
		note,
		signedIn: $i != null,
		userId: $i?.id,
		isModerator: $i?.isModerator,
		isAdmin: $i?.isAdmin,
		devMode: prefer.s.devMode,
		webTranslatorAvailable: Boolean(prefer.s['experimental.enableWebTranslatorApi'] && isInBrowserTranslationAvailable),
		canUseTranslator: $i?.policies.canUseTranslator ?? false,
		translatorAvailable: instance.translatorAvailable ?? false,
		canUseLlm: Boolean(($i?.policies.canUseGeminiLLMAPI ?? false) || prefer.s.openaiToken),
		canUseMakePrivate: $i?.policies.canUseMakePrivate ?? false,
		directRenote: prefer.s.directRenote,
	};
}

function createNoteMenuActionRuntimeContext(props: NoteMenuActionProps, appearNote: Misskey.entities.Note): NoteMenuActionRuntimeContext {
	let statePromise: Promise<Misskey.entities.NotesStateResponse> | null = null;

	return {
		...createNoteMenuActionVisibilityContext(appearNote),
		originalNote: props.note,
		translation: props.translation,
		translating: props.translating,
		isPinned: $i != null && ($i.pinnedNoteIds ?? []).includes(appearNote.id),
		loadNoteState: () => {
			statePromise ??= misskeyApi('notes/state', {
				noteId: appearNote.id,
			});
			return statePromise;
		},
		deps: createNoteMenuActionDeps(),
	};
}

function pushMenuAction(menuItems: MenuItem[], action: NoteFooterMenuActionKey, ctx: NoteMenuActionRuntimeContext): void {
	if (!isNoteMenuActionVisible(action, ctx, 'menu')) return;
	menuItems.push(noteMenuActionRegistry[action].createMenuItem(ctx));
}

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
	return createReportAbuseMenuItem(note, text, createNoteMenuActionDeps());
}

export function getCopyNoteLinkMenu(note: Misskey.entities.Note, text: string): MenuItem {
	return createCopyNoteLinkMenuItem(note, text, createNoteMenuActionDeps());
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

	const cleanups = [] as (() => void)[];
	const menuActionContext = createNoteMenuActionRuntimeContext(props, appearNote);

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

	const menuItems: MenuItem[] = [];

	if ($i) {
		const includeStateDependentItems = props.includeStateDependentItems ?? true;

		if (props.currentClip?.userId === $i.id) {
			menuItems.push({
				noteFooterAction: 'unclip',
				icon: 'ti ti-backspace',
				text: i18n.ts.unclip,
				danger: true,
				action: unclip,
			}, { type: 'divider' });
		}

		pushMenuAction(menuItems, 'details', menuActionContext);
		pushMenuAction(menuItems, 'quote', menuActionContext);
		pushMenuAction(menuItems, 'copyContent', menuActionContext);
		pushMenuAction(menuItems, 'copyLink', menuActionContext);
		pushMenuAction(menuItems, 'copyRemoteLink', menuActionContext);
		pushMenuAction(menuItems, 'showOnRemote', menuActionContext);
		pushMenuAction(menuItems, 'embed', menuActionContext);

		if (isSupportShare()) {
			menuItems.push({
				noteFooterAction: 'share',
				icon: 'ti ti-share',
				text: i18n.ts.share,
				action: share,
			});
		}

		pushMenuAction(menuItems, 'translate', menuActionContext);
		pushMenuAction(menuItems, 'summarizeNote', menuActionContext);

		if (includeStateDependentItems) {
			menuItems.push({ type: 'divider' });
			pushMenuAction(menuItems, 'favorite', menuActionContext);
		}

		menuItems.push({
			type: 'parent',
			noteFooterAction: 'clip',
			icon: 'ti ti-paperclip',
			text: i18n.ts.clip,
			children: () => getNoteClipMenu(props),
		});

		if (includeStateDependentItems) {
			pushMenuAction(menuItems, 'muteThread', menuActionContext);
		}

		pushMenuAction(menuItems, 'pin', menuActionContext);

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

		if (isNoteMenuActionVisible('reportAbuse', menuActionContext, 'menu')) {
			menuItems.push({ type: 'divider' });
			pushMenuAction(menuItems, 'reportAbuse', menuActionContext);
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
			pushMenuAction(menuItems, 'deleteAndEdit', menuActionContext);
			pushMenuAction(menuItems, 'makePrivate', menuActionContext);
			if (props.currentAntenna != null) {
				menuItems.push({
					noteFooterAction: 'removeFromAntenna',
					icon: 'ti ti-trash',
					text: i18n.ts.removeFromAntenna,
					danger: true,
					action: removeFromAntenna,
				});
			}
			pushMenuAction(menuItems, 'delete', menuActionContext);
			pushMenuAction(menuItems, 'deleteWithFiles', menuActionContext);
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
		pushMenuAction(menuItems, 'details', menuActionContext);
		pushMenuAction(menuItems, 'copyContent', menuActionContext);
		pushMenuAction(menuItems, 'copyLink', menuActionContext);
		pushMenuAction(menuItems, 'copyRemoteLink', menuActionContext);
		pushMenuAction(menuItems, 'showOnRemote', menuActionContext);
		pushMenuAction(menuItems, 'embed', menuActionContext);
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

	if (isNoteMenuActionVisible('copyNoteId', menuActionContext, 'menu')) {
		menuItems.push({ type: 'divider' });
		pushMenuAction(menuItems, 'copyNoteId', menuActionContext);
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

export async function runNoteFooterMenuAction(props: NoteMenuActionProps, action: string, ev: MouseEvent): Promise<void> {
	if (!isNoteFooterMenuActionKey(action)) return;

	const anchorElement = ev.currentTarget as HTMLElement;
	const appearNote = getAppearNote(props.note) ?? props.note;
	const menuActionContext = createNoteMenuActionRuntimeContext(props, appearNote);
	if (!isNoteMenuActionVisible(action, menuActionContext, 'footer')) return;

	const definition = noteMenuActionRegistry[action];
	const state = definition.prepare != null
		? await definition.prepare(menuActionContext).catch(() => null)
		: undefined;
	if (definition.prepare != null && state == null) return;

	void definition.run(menuActionContext, {
		event: ev,
		anchorElement,
		state: state ?? undefined,
	});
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
