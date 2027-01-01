/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
import type { StoryObj } from '@storybook/vue3';
import { HttpResponse, http } from 'msw';
import { commonHandlers } from '../../.storybook/mocks.js';
import MkUserSetupDialog_Profile from './MkUserSetupDialog.Profile.vue';

const paletteColors = [
	'#f2d6d6', '#f2e3d6', '#f2f0d6', '#e3f2d6',
	'#d6f2dc', '#d6f2ef', '#d6e3f2', '#dcd6f2',
	'#ecd6f2', '#f2d6e9', '#f2d6dc', '#e8e3dc',
];
export const Default = {
	render(args) {
		return {
			components: {
				MkUserSetupDialog_Profile,
			},
			setup() {
				return {
					args,
				};
			},
			template: '<MkUserSetupDialog_Profile v-bind="args" />',
		};
	},
	args: {
		forceMonoIcon: false,
		draftColor: null,
	},
	parameters: {
		layout: 'centered',
	},
} satisfies StoryObj<typeof MkUserSetupDialog_Profile>;

export const MonoIconEnforced = {
	...Default,
	args: {
		...Default.args,
		forceMonoIcon: true,
		autoApplyFailed: true,
	},
	parameters: {
		layout: 'centered',
		msw: {
			handlers: [
				...commonHandlers,
				http.post('/api/i/mono-icon-palette', () => {
					return HttpResponse.json({ colors: paletteColors, initial: paletteColors[0] });
				}),
				http.post('/api/i/apply-mono-icon', () => {
					return HttpResponse.json({});
				}),
			],
		},
	},
} satisfies StoryObj<typeof MkUserSetupDialog_Profile>;
