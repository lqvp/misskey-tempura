/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
import type { StoryObj } from '@storybook/vue3';
import MkUserSetupDialog_Privacy from '@/components/MkUserSetupDialog.Privacy.vue';
export const Default = {
	render(args) {
		return {
			components: {
				MkUserSetupDialog_Privacy,
			},
			setup() {
				return {
					args,
				};
			},
			template: '<MkUserSetupDialog_Privacy v-bind="args" />',
		};
	},
	args: {

	},
	parameters: {
		layout: 'centered',
	},
} satisfies StoryObj<typeof MkUserSetupDialog_Privacy>;
