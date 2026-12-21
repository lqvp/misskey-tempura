/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { action } from 'storybook/actions';
import type { StoryObj } from '@storybook/vue3';
import { commonHandlers } from '../../.storybook/mocks.js';
import MkServerExtensionInstallDialog from './MkServerExtensionInstallDialog.vue';

const source = `/// @ 1.0.0

### {
	name: "Server plugin"
	version: "1.0.0"
	author: "server"
	description: "Server-provided example plugin"
	permissions: []
}
`;

export const Default = {
	render(args) {
		return {
			components: {
				MkServerExtensionInstallDialog,
			},
			setup() {
				return {
					args,
				};
			},
			computed: {
				events() {
					return {
						confirm: action('confirm'),
						closed: action('closed'),
					};
				},
			},
			template: '<MkServerExtensionInstallDialog v-bind="args" v-on="events" />',
		};
	},
	args: {
		extension: {
			type: 'plugin',
			raw: source,
			meta: {
				name: 'Server plugin',
				version: '1.0.0',
				author: 'server',
				description: 'Server-provided example plugin',
				permissions: [],
			},
		},
	},
	parameters: {
		layout: 'centered',
		msw: {
			handlers: commonHandlers,
		},
	},
} satisfies StoryObj<typeof MkServerExtensionInstallDialog>;
