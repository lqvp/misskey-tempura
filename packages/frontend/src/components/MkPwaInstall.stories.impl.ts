/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
import type { StoryObj } from '@storybook/vue3';
import MkPwaInstall from './MkPwaInstall.vue';

export const Default = {
	render(args) {
		return {
			components: {
				MkPwaInstall,
			},
			setup() {
				return {
					args,
				};
			},
			template: '<MkPwaInstall v-bind="args" />',
		};
	},
	parameters: {
		layout: 'centered',
	},
} satisfies StoryObj<typeof MkPwaInstall>;
