/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { action } from 'storybook/actions';
import type { StoryObj } from '@storybook/vue3';
import MkPwaInstallSuggestion from './MkPwaInstallSuggestion.vue';

export const Default = {
	render(args) {
		return {
			components: {
				MkPwaInstallSuggestion,
			},
			setup() {
				return {
					args,
				};
			},
			computed: {
				events() {
					return {
						closed: action('closed'),
					};
				},
			},
			template: '<MkPwaInstallSuggestion v-bind="args" v-on="events" />',
		};
	},
	parameters: {
		layout: 'fullscreen',
	},
} satisfies StoryObj<typeof MkPwaInstallSuggestion>;
