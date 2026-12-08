/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
/* eslint-disable import/no-default-export */
import type { StoryObj } from '@storybook/vue3';
import MkLlmTaskCenter from './MkLlmTaskCenter.vue';

export const Default = {
	render(args) {
		return {
			components: {
				MkLlmTaskCenter,
			},
			setup() {
				return {
					args,
				};
			},
			template: '<MkLlmTaskCenter v-bind="args" />',
		};
	},
	args: {},
	parameters: {
		layout: 'fullscreen',
	},
} satisfies StoryObj<typeof MkLlmTaskCenter>;
