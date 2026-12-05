/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { action } from 'storybook/actions';
import type { StoryObj } from '@storybook/vue3';
import * as Misskey from 'misskey-js';
import MkLlmPostReviewDialog from '@tempura/frontend/components/MkLlmPostReviewDialog.vue';

const file = {
	id: 'file1',
	name: 'cat.jpg',
	type: 'image/jpeg',
	url: '/static-assets/icons/192.png',
	thumbnailUrl: '/static-assets/icons/192.png',
	comment: null,
	isSensitive: false,
} as Misskey.entities.DriveFile;

export const Default = {
	render(args) {
		return {
			components: { MkLlmPostReviewDialog },
			setup() {
				return { args };
			},
			computed: {
				events() {
					return {
						applyCw: action('applyCw'),
						applyAlt: action('applyAlt'),
						closed: action('closed'),
					};
				},
			},
			template: '<MkLlmPostReviewDialog v-bind="args" v-on="events" />',
		};
	},
	args: {
		review: {
			summary: '内容は理解できますが、画像の説明がありません。',
			suggestions: ['冒頭で何の写真かを短く示すと読みやすくなります。'],
			cw: {
				needed: true,
				reason: '映画の結末に触れています。',
				suggestion: '映画のネタバレ',
			},
			altTexts: [{ fileIndex: 1, alt: '机の上で座っている白い猫' }],
		},
		files: [file],
	},
	parameters: {
		layout: 'centered',
	},
} satisfies StoryObj<typeof MkLlmPostReviewDialog>;
