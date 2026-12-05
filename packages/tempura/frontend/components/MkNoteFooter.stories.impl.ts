/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable import/no-default-export */
import type { StoryObj } from '@storybook/vue3';
import type * as Misskey from 'misskey-js';
import MkNoteFooter from '@tempura/frontend/components/MkNoteFooter.vue';
import type { ReactiveNoteData } from '@/composables/use-note-capture.js';

const note = {
	id: 'storybook-note',
	createdAt: '2024-01-01T00:00:00.000Z',
	userId: 'storybook-user',
	user: {
		id: 'storybook-user',
		name: '藍',
		username: 'ai',
		host: null,
		avatarUrl: null,
		avatarBlurhash: null,
		avatarDecorations: [],
		emojis: {},
		onlineStatus: 'unknown',
	},
	text: 'Storybook用のノートです',
	cw: null,
	visibility: 'public',
	localOnly: false,
	reactionAcceptance: null,
	reactions: {},
	reactionCount: 0,
	reactionEmojis: {},
	myReaction: null,
	repliesCount: 1,
	renoteCount: 2,
	files: [],
	fileIds: [],
} as unknown as Misskey.entities.Note;

const reactiveNote: ReactiveNoteData = {
	reactions: {},
	reactionCount: 0,
	reactionEmojis: {},
	myReaction: null,
	myReactions: [],
	pollChoices: [],
};

export const Default = {
	render(args) {
		return {
			components: {
				MkNoteFooter,
			},
			setup() {
				return {
					args,
				};
			},
			template: '<div style="display: flex; align-items: center; gap: 28px; padding: 8px;"><MkNoteFooter v-bind="args"/></div>',
		};
	},
	args: {
		note,
		reactiveNote,
		canRenote: true,
		buttonClass: '',
		countClass: '',
		registerButtonRef: () => {},
	},
	parameters: {
		layout: 'centered',
	},
} satisfies StoryObj<typeof MkNoteFooter>;
