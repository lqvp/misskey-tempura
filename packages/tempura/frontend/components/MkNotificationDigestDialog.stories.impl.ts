/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { action } from 'storybook/actions';
import type { StoryObj } from '@storybook/vue3';
import MkNotificationDigestDialog from '@tempura/frontend/components/MkNotificationDigestDialog.vue';

export const Default = {
	render(args) {
		return {
			components: { MkNotificationDigestDialog },
			setup() {
				return { args };
			},
			computed: {
				events() {
					return {
						closed: action('closed'),
					};
				},
			},
			template: '<MkNotificationDigestDialog v-bind="args" v-on="events" />',
		};
	},
	args: {
		digest: {
			count: 12,
			fallbackText: null,
			topics: [{
				title: 'Misskey の不具合相談',
				summary: 'alice から通知不具合について返信があり、追加情報を求められています。',
				noteIds: ['note1'],
				refs: [{ seqId: 'n1', noteId: 'note1', username: '@alice' }],
			}],
		},
	},
	parameters: {
		layout: 'centered',
	},
} satisfies StoryObj<typeof MkNotificationDigestDialog>;
