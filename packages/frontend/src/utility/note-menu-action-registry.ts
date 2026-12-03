/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import type { Ref } from 'vue';
import { url } from '@@/js/config.js';
import { i18n } from '@/i18n.js';
import { globalEvents } from '@/events.js';
import { miLocalStorage } from '@/local-storage.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { claimAchievement } from '@/utility/achievements.js';
import type { MenuButton } from '@/types/menu.js';
import type { PostFormProps } from '@/types/post-form.js';

export const noteFooterCoreActionKeys = [
	'reply',
	'renote',
	'like',
	'reaction',
	'clip',
	'menu',
] as const;

export const noteFooterMenuActionKeys = [
	'details',
	'quote',
	'copyContent',
	'copyLink',
	'copyRemoteLink',
	'showOnRemote',
	'embed',
	'translate',
	'summarizeNote',
	'favorite',
	'muteThread',
	'pin',
	'reportAbuse',
	'deleteAndEdit',
	'makePrivate',
	'delete',
	'deleteWithFiles',
	'copyNoteId',
] as const;

export type NoteFooterCoreActionKey = (typeof noteFooterCoreActionKeys)[number];
export type NoteFooterMenuActionKey = (typeof noteFooterMenuActionKeys)[number];
export type NoteFooterActionKey = NoteFooterCoreActionKey | NoteFooterMenuActionKey;
export type NoteMenuActionSurface = 'menu' | 'footer';

export function canRenoteNote(note: Misskey.entities.Note, userId?: string): boolean {
	return ['public', 'public_non_ltl', 'home'].includes(note.visibility) || (note.visibility === 'followers' && note.userId === userId);
}

export type NoteMenuActionVisibilityContext = {
	note: Misskey.entities.Note;
	signedIn: boolean;
	userId?: string;
	isModerator?: boolean;
	isAdmin?: boolean;
	devMode: boolean;
	webTranslatorAvailable: boolean;
	canUseTranslator: boolean;
	translatorAvailable: boolean;
	canUseLlm: boolean;
	canUseMakePrivate: boolean;
	directRenote?: boolean;
};

export type NoteMenuActionDeps = {
	os: {
		apiWithDialog: <E extends keyof Misskey.Endpoints>(
			endpoint: E,
			data: Misskey.Endpoints[E]['req'],
			token?: string | null | undefined,
			customErrors?: Record<string, { title?: string; text: string }>,
		) => Promise<unknown>;
		confirm: (props: { type: 'warning' | 'question' | 'info'; text: string }) => Promise<{ canceled: boolean }>;
		pageWindow: (path: string) => void;
		post: (props: PostFormProps) => unknown;
		popupAsyncWithDialog: typeof import('@/os.js')['popupAsyncWithDialog'];
	};
	copyToClipboard: (input: string | null) => void;
	directQuote: (props: {
		note: Misskey.entities.Note;
		mock?: boolean;
		anchorElement?: HTMLElement;
	}) => unknown;
	genEmbedCode: (entity: 'notes', id: string) => unknown;
	showNoteSummary: (note: Misskey.entities.Note) => Promise<void>;
};

export type NoteMenuActionPresentationState = {
	isFavorited?: boolean;
	isMutedThread?: boolean;
	isPinned?: boolean;
};

export type NoteMenuActionRuntimeContext = NoteMenuActionVisibilityContext & {
	originalNote: Misskey.entities.Note;
	translation: Ref<Misskey.entities.NotesTranslateResponse | null>;
	translating: Ref<boolean>;
	isPinned: boolean;
	loadNoteState: () => Promise<Misskey.entities.NotesStateResponse>;
	deps: NoteMenuActionDeps;
};

export type NoteMenuActionRunOptions = {
	event?: MouseEvent | PointerEvent;
	anchorElement?: HTMLElement;
	state?: NoteMenuActionPresentationState;
};

export type NoteMenuActionPresentation = {
	title: string;
	icon: string;
	danger?: boolean;
};

export type NoteMenuActionDefinition = {
	id: NoteFooterMenuActionKey;
	title: () => string;
	icon: string;
	danger?: boolean;
	getPresentation?: (surface: NoteMenuActionSurface, state?: NoteMenuActionPresentationState) => NoteMenuActionPresentation;
	isVisible: (ctx: NoteMenuActionVisibilityContext, surface: NoteMenuActionSurface) => boolean;
	prepare?: (ctx: NoteMenuActionRuntimeContext) => Promise<NoteMenuActionPresentationState>;
	createMenuItem: (ctx: NoteMenuActionRuntimeContext) => MenuButton | Promise<MenuButton>;
	run: (ctx: NoteMenuActionRuntimeContext, options?: NoteMenuActionRunOptions) => void | Promise<void>;
};

function getRemoteLink(note: Misskey.entities.Note): string | null {
	return note.url ?? note.uri ?? null;
}

function canEmbedNote(note: Misskey.entities.Note): boolean {
	return getRemoteLink(note) == null && !['specified', 'followers'].includes(note.visibility);
}

function hasRemoteLink(note: Misskey.entities.Note): boolean {
	return Boolean(getRemoteLink(note));
}

function isOwnNote(ctx: NoteMenuActionVisibilityContext): boolean {
	return ctx.note.userId === ctx.userId;
}

function canModerateNote(ctx: NoteMenuActionVisibilityContext): boolean {
	return isOwnNote(ctx) || ctx.isModerator === true || ctx.isAdmin === true;
}

function getBasePresentation(definition: NoteMenuActionDefinition, surface: NoteMenuActionSurface, state?: NoteMenuActionPresentationState): NoteMenuActionPresentation {
	return definition.getPresentation?.(surface, state) ?? {
		title: definition.title(),
		icon: definition.icon,
		danger: definition.danger,
	};
}

function createRegisteredMenuItem(definition: NoteMenuActionDefinition, ctx: NoteMenuActionRuntimeContext, state?: NoteMenuActionPresentationState): MenuButton {
	const presentation = getBasePresentation(definition, 'menu', state);
	return {
		noteFooterAction: definition.id,
		icon: `ti ${presentation.icon}`,
		text: presentation.title,
		danger: presentation.danger,
		action: (ev) => {
			void definition.run(ctx, { event: ev, state });
		},
	};
}

export function getNoteMenuActionPresentation(action: NoteFooterMenuActionKey, surface: NoteMenuActionSurface, state?: NoteMenuActionPresentationState): NoteMenuActionPresentation {
	return getBasePresentation(noteMenuActionRegistry[action], surface, state);
}

export function isNoteMenuActionVisible(action: NoteFooterMenuActionKey, ctx: NoteMenuActionVisibilityContext, surface: NoteMenuActionSurface): boolean {
	return noteMenuActionRegistry[action].isVisible(ctx, surface);
}

function copyNoteLink(note: Misskey.entities.Note, deps: NoteMenuActionDeps): void {
	deps.copyToClipboard(`${url}/notes/${note.id}`);
}

export function createCopyNoteLinkMenuItem(note: Misskey.entities.Note, text: string, deps: NoteMenuActionDeps): MenuButton {
	return {
		noteFooterAction: 'copyLink',
		icon: 'ti ti-link',
		text,
		action: () => {
			copyNoteLink(note, deps);
		},
	};
}

async function reportAbuse(note: Misskey.entities.Note, deps: NoteMenuActionDeps): Promise<void> {
	const localUrl = `${url}/notes/${note.id}`;
	let noteInfo = '';
	if (note.url ?? note.uri != null) noteInfo = `Note: ${note.url ?? note.uri}\n`;
	noteInfo += `Local Note: ${localUrl}\n`;
	const { dispose } = await deps.os.popupAsyncWithDialog(import('@/components/MkAbuseReportWindow.vue').then(x => x.default), {
		user: note.user,
		initialComment: `${noteInfo}-----\n`,
	}, {
		closed: () => dispose(),
	});
}

export function createReportAbuseMenuItem(note: Misskey.entities.Note, text: string, deps: NoteMenuActionDeps): MenuButton {
	return {
		noteFooterAction: 'reportAbuse',
		icon: 'ti ti-exclamation-circle',
		text,
		action: async (): Promise<void> => {
			await reportAbuse(note, deps);
		},
	};
}

function deleteNote(ctx: NoteMenuActionRuntimeContext): void {
	ctx.deps.os.confirm({
		type: 'warning',
		text: i18n.ts.noteDeleteConfirm,
	}).then(({ canceled }) => {
		if (canceled) return;
		if (ctx.userId == null) return;

		misskeyApi('notes/delete', {
			noteId: ctx.note.id,
		}).then(() => {
			globalEvents.emit('noteDeleted', ctx.note.id);
		});

		if (Date.now() - new Date(ctx.note.createdAt).getTime() < 1000 * 60 && ctx.note.userId === ctx.userId) {
			claimAchievement('noteDeletedWithin1min');
		}
	});
}

function deleteAndEdit(ctx: NoteMenuActionRuntimeContext): void {
	ctx.deps.os.confirm({
		type: 'warning',
		text: i18n.ts.deleteAndEditConfirm,
	}).then(({ canceled }) => {
		if (canceled) return;
		if (ctx.userId == null) return;

		misskeyApi('notes/delete', {
			noteId: ctx.note.id,
		}).then(() => {
			globalEvents.emit('noteDeleted', ctx.note.id);
		});

		ctx.deps.os.post({ initialNote: ctx.note, renote: ctx.note.renote, reply: ctx.note.reply, channel: ctx.note.channel });

		if (Date.now() - new Date(ctx.note.createdAt).getTime() < 1000 * 60 && ctx.note.userId === ctx.userId) {
			claimAchievement('noteDeletedWithin1min');
		}
	});
}

function deleteWithFiles(ctx: NoteMenuActionRuntimeContext): void {
	ctx.deps.os.confirm({
		type: 'warning',
		text: i18n.ts.deleteWithFilesConfirm,
	}).then(async ({ canceled }) => {
		if (canceled) return;

		await misskeyApi('notes/delete', {
			noteId: ctx.note.id,
		});
		globalEvents.emit('noteDeleted', ctx.note.id);

		if (ctx.note.files && ctx.note.files.length > 0) {
			await Promise.all(
				ctx.note.files.map(file =>
					misskeyApi('drive/files/delete', {
						fileId: file.id,
					}),
				),
			);
		}

		if (Date.now() - new Date(ctx.note.createdAt).getTime() < 1000 * 60 && ctx.userId != null && ctx.note.userId === ctx.userId) {
			claimAchievement('noteDeletedWithin1min');
		}
	});
}

function makePrivate(ctx: NoteMenuActionRuntimeContext): void {
	ctx.deps.os.confirm({
		type: 'warning',
		text: `${i18n.ts._makePrivate.description} ${i18n.ts._makePrivate.confirm}`,
	}).then(({ canceled }) => {
		if (canceled) return;

		misskeyApi('notes/make-private', {
			noteId: ctx.note.id,
		});
	});
}

function toggleFavorite(ctx: NoteMenuActionRuntimeContext, favorite: boolean): Promise<void> {
	claimAchievement('noteFavorited1');
	return ctx.deps.os.apiWithDialog(favorite ? 'notes/favorites/create' : 'notes/favorites/delete', {
		noteId: ctx.note.id,
	}).then(() => {
		globalEvents.emit('noteFavoriteChanged', ctx.note.id, favorite);
	});
}

function toggleThreadMute(ctx: NoteMenuActionRuntimeContext, mute: boolean): Promise<void> {
	return ctx.deps.os.apiWithDialog(mute ? 'notes/thread-muting/create' : 'notes/thread-muting/delete', {
		noteId: ctx.note.id,
	}).then(() => {
		globalEvents.emit('noteThreadMuteChanged', ctx.note.id, mute);
	});
}

function togglePin(ctx: NoteMenuActionRuntimeContext, pin: boolean): void {
	ctx.deps.os.apiWithDialog(pin ? 'i/pin' : 'i/unpin', {
		noteId: ctx.note.id,
	}, undefined, {
		'72dab508-c64d-498f-8740-a8eec1ba385a': {
			text: i18n.ts.pinLimitExceeded,
		},
	});
}

async function translate(ctx: NoteMenuActionRuntimeContext): Promise<void> {
	if (ctx.translation.value != null) return;

	let text = ctx.note.text ?? '';
	if (ctx.note.cw != null) {
		text = `${ctx.note.cw}\n-----\n${text}`;
	}

	if (ctx.webTranslatorAvailable && text.trim() !== '') {
		ctx.translating.value = true;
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
				ctx.translation.value = {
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
			ctx.translation.value = {
				sourceLang: langResult[0]?.detectedLanguage ?? 'unknown',
				text: translated,
			};
		} finally {
			ctx.translating.value = false;
		}
	} else if (ctx.canUseTranslator && ctx.translatorAvailable) {
		ctx.translating.value = true;
		const res = await misskeyApi('notes/translate', {
			noteId: ctx.note.id,
			targetLang: miLocalStorage.getItem('lang') ?? navigator.language,
		});
		ctx.translating.value = false;
		ctx.translation.value = res;
	}
}

const alwaysVisible = () => true;
const signedInOnly = (ctx: NoteMenuActionVisibilityContext) => ctx.signedIn;

export const noteMenuActionRegistry: Record<NoteFooterMenuActionKey, NoteMenuActionDefinition> = {
	details: {
		id: 'details',
		title: () => i18n.ts.details,
		icon: 'ti-info-circle',
		isVisible: alwaysVisible,
		createMenuItem: (ctx) => createRegisteredMenuItem(noteMenuActionRegistry.details, ctx),
		run: (ctx) => {
			ctx.deps.os.pageWindow(`/notes/${ctx.note.id}`);
		},
	},
	quote: {
		id: 'quote',
		title: () => i18n.ts.quote,
		icon: 'ti-quote',
		isVisible: (ctx, surface) => ctx.signedIn && canRenoteNote(ctx.note, ctx.userId) && (surface === 'footer' || ctx.directRenote === true),
		createMenuItem: (ctx) => createRegisteredMenuItem(noteMenuActionRegistry.quote, ctx),
		run: (ctx, options) => {
			if (!canRenoteNote(ctx.note, ctx.userId)) return;
			ctx.deps.directQuote({
				note: options?.anchorElement != null ? ctx.originalNote : ctx.note,
				anchorElement: options?.anchorElement,
			});
		},
	},
	copyContent: {
		id: 'copyContent',
		title: () => i18n.ts.copyContent,
		icon: 'ti-copy',
		isVisible: alwaysVisible,
		createMenuItem: (ctx) => createRegisteredMenuItem(noteMenuActionRegistry.copyContent, ctx),
		run: (ctx) => {
			ctx.deps.copyToClipboard(ctx.note.text);
		},
	},
	copyLink: {
		id: 'copyLink',
		title: () => i18n.ts.copyLink,
		icon: 'ti-link',
		isVisible: alwaysVisible,
		createMenuItem: (ctx) => createRegisteredMenuItem(noteMenuActionRegistry.copyLink, ctx),
		run: (ctx) => {
			copyNoteLink(ctx.note, ctx.deps);
		},
	},
	copyRemoteLink: {
		id: 'copyRemoteLink',
		title: () => i18n.ts.copyRemoteLink,
		icon: 'ti-link',
		isVisible: (ctx) => hasRemoteLink(ctx.note),
		createMenuItem: (ctx) => createRegisteredMenuItem(noteMenuActionRegistry.copyRemoteLink, ctx),
		run: (ctx) => {
			const link = getRemoteLink(ctx.note);
			if (link) ctx.deps.copyToClipboard(link);
		},
	},
	showOnRemote: {
		id: 'showOnRemote',
		title: () => i18n.ts.showOnRemote,
		icon: 'ti-external-link',
		isVisible: (ctx) => hasRemoteLink(ctx.note),
		createMenuItem: (ctx) => createRegisteredMenuItem(noteMenuActionRegistry.showOnRemote, ctx),
		run: (ctx) => {
			const link = getRemoteLink(ctx.note);
			if (link) window.open(link, '_blank', 'noopener');
		},
	},
	embed: {
		id: 'embed',
		title: () => i18n.ts.embed,
		icon: 'ti-code',
		isVisible: (ctx) => canEmbedNote(ctx.note),
		createMenuItem: (ctx) => createRegisteredMenuItem(noteMenuActionRegistry.embed, ctx),
		run: (ctx) => {
			void ctx.deps.genEmbedCode('notes', ctx.note.id);
		},
	},
	translate: {
		id: 'translate',
		title: () => i18n.ts.translate,
		icon: 'ti-language-hiragana',
		isVisible: (ctx) => ctx.signedIn && (ctx.webTranslatorAvailable || (ctx.canUseTranslator && ctx.translatorAvailable)),
		createMenuItem: (ctx) => createRegisteredMenuItem(noteMenuActionRegistry.translate, ctx),
		run: async (ctx) => {
			await translate(ctx);
		},
	},
	summarizeNote: {
		id: 'summarizeNote',
		title: () => i18n.ts._llm.summarizeNote,
		icon: 'ti-file-text',
		isVisible: (ctx) => ctx.signedIn && ctx.canUseLlm,
		createMenuItem: (ctx) => createRegisteredMenuItem(noteMenuActionRegistry.summarizeNote, ctx),
		run: async (ctx) => {
			await ctx.deps.showNoteSummary(ctx.note);
		},
	},
	favorite: {
		id: 'favorite',
		title: () => i18n.ts.favorite,
		icon: 'ti-star',
		getPresentation: (surface, state) => {
			if (state?.isFavorited) {
				return { title: i18n.ts.unfavorite, icon: 'ti-star-off' };
			}
			if (surface === 'footer' && state != null && state.isFavorited == null) {
				return { title: i18n.ts.favoriteToggle, icon: 'ti-star' };
			}
			return { title: i18n.ts.favorite, icon: 'ti-star' };
		},
		isVisible: signedInOnly,
		prepare: (ctx) => ctx.loadNoteState(),
		createMenuItem: (ctx) => ctx.loadNoteState().then(state => createRegisteredMenuItem(noteMenuActionRegistry.favorite, ctx, state)),
		run: (ctx, options) => {
			if (options?.state?.isFavorited == null) return;
			return toggleFavorite(ctx, !options.state.isFavorited);
		},
	},
	muteThread: {
		id: 'muteThread',
		title: () => i18n.ts.muteThread,
		icon: 'ti-message-off',
		getPresentation: (surface, state) => {
			if (state?.isMutedThread) {
				return { title: i18n.ts.unmuteThread, icon: 'ti-message-off' };
			}
			if (surface === 'footer' && state != null && state.isMutedThread == null) {
				return { title: i18n.ts.muteThreadToggle, icon: 'ti-message-off' };
			}
			return { title: i18n.ts.muteThread, icon: 'ti-message-off' };
		},
		isVisible: signedInOnly,
		prepare: (ctx) => ctx.loadNoteState(),
		createMenuItem: (ctx) => ctx.loadNoteState().then(state => createRegisteredMenuItem(noteMenuActionRegistry.muteThread, ctx, state)),
		run: (ctx, options) => {
			if (options?.state?.isMutedThread == null) return;
			return toggleThreadMute(ctx, !options.state.isMutedThread);
		},
	},
	pin: {
		id: 'pin',
		title: () => i18n.ts.pin,
		icon: 'ti-pin',
		getPresentation: (surface, state) => {
			if (surface === 'menu' && state?.isPinned) {
				return { title: i18n.ts.unpin, icon: 'ti-pinned-off' };
			}
			return { title: i18n.ts.pin, icon: 'ti-pin' };
		},
		isVisible: (ctx) => ctx.signedIn && isOwnNote(ctx),
		createMenuItem: (ctx) => createRegisteredMenuItem(noteMenuActionRegistry.pin, ctx, { isPinned: ctx.isPinned }),
		run: (ctx, options) => {
			const isPinned = options?.state?.isPinned ?? ctx.isPinned;
			togglePin(ctx, !isPinned);
		},
	},
	reportAbuse: {
		id: 'reportAbuse',
		title: () => i18n.ts.reportAbuse,
		icon: 'ti-exclamation-circle',
		isVisible: (ctx) => ctx.signedIn && !isOwnNote(ctx),
		createMenuItem: (ctx) => createRegisteredMenuItem(noteMenuActionRegistry.reportAbuse, ctx),
		run: async (ctx) => {
			await reportAbuse(ctx.note, ctx.deps);
		},
	},
	deleteAndEdit: {
		id: 'deleteAndEdit',
		title: () => i18n.ts.deleteAndEdit,
		icon: 'ti-edit',
		isVisible: (ctx) => ctx.signedIn && isOwnNote(ctx),
		createMenuItem: (ctx) => createRegisteredMenuItem(noteMenuActionRegistry.deleteAndEdit, ctx),
		run: (ctx) => {
			deleteAndEdit(ctx);
		},
	},
	makePrivate: {
		id: 'makePrivate',
		title: () => i18n.ts._makePrivate.text,
		icon: 'ti-eye-off',
		danger: true,
		isVisible: (ctx) => ctx.signedIn && isOwnNote(ctx) && ctx.canUseMakePrivate,
		createMenuItem: (ctx) => createRegisteredMenuItem(noteMenuActionRegistry.makePrivate, ctx),
		run: (ctx) => {
			makePrivate(ctx);
		},
	},
	delete: {
		id: 'delete',
		title: () => i18n.ts.delete,
		icon: 'ti-trash',
		danger: true,
		isVisible: (ctx) => ctx.signedIn && canModerateNote(ctx),
		createMenuItem: (ctx) => createRegisteredMenuItem(noteMenuActionRegistry.delete, ctx),
		run: (ctx) => {
			deleteNote(ctx);
		},
	},
	deleteWithFiles: {
		id: 'deleteWithFiles',
		title: () => i18n.ts.deleteWithFiles,
		icon: 'ti-copy-x',
		danger: true,
		isVisible: (ctx) => ctx.signedIn && canModerateNote(ctx) && (ctx.note.files?.length ?? 0) > 0,
		createMenuItem: (ctx) => createRegisteredMenuItem(noteMenuActionRegistry.deleteWithFiles, ctx),
		run: (ctx) => {
			deleteWithFiles(ctx);
		},
	},
	copyNoteId: {
		id: 'copyNoteId',
		title: () => i18n.ts.copyNoteId,
		icon: 'ti-hash',
		isVisible: (ctx, surface) => ctx.devMode && (surface === 'menu' || ctx.signedIn),
		createMenuItem: (ctx) => createRegisteredMenuItem(noteMenuActionRegistry.copyNoteId, ctx),
		run: (ctx) => {
			ctx.deps.copyToClipboard(ctx.note.id);
		},
	},
};
