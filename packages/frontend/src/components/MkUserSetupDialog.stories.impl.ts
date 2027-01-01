/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
import type { StoryObj } from '@storybook/vue3';
import { HttpResponse, http } from 'msw';
import { commonHandlers } from '../../.storybook/mocks.js';
import { userDetailed } from '../../.storybook/fakes.js';
import MkUserSetupDialog from './MkUserSetupDialog.vue';
export const Default = {
	render(args) {
		return {
			components: {
				MkUserSetupDialog,
			},
			setup() {
				return {
					args,
				};
			},
			template: '<MkUserSetupDialog v-bind="args" />',
		};
	},
	args: {

	},
	parameters: {
		layout: 'centered',
		msw: {
			handlers: [
				...commonHandlers,
				http.post('/api/users', () => {
					return HttpResponse.json([
						userDetailed('44'),
						userDetailed('49'),
					]);
				}),
				http.post('/api/pinned-users', () => {
					return HttpResponse.json([
						userDetailed('44'),
						userDetailed('49'),
					]);
				}),
				http.post('/api/i', () => {
					return HttpResponse.json({ avatarId: null, avatarUrl: null, avatarBlurhash: null, policies: { forceMonoIcon: true } });
				}),
				http.post('/api/i/mono-icon-palette', () => {
					return HttpResponse.json({
						colors: [
							'#f2d6d6', '#f2e3d6', '#f2f0d6', '#e3f2d6',
							'#d6f2dc', '#d6f2ef', '#d6e3f2', '#dcd6f2',
							'#ecd6f2', '#f2d6e9', '#f2d6dc', '#e8e3dc',
						],
						initial: '#f2d6d6',
					});
				}),
				http.post('/api/i/apply-mono-icon', () => {
					return HttpResponse.json({
						avatarId: 'monoIconAvatar',
						avatarUrl: 'https://example.com/files/monoicon.png',
						avatarBlurhash: 'eQFRshof5NWBRi},juayfPju53WB?0ofs;s*a{ofjuay^SoMEJR%ay',
						policies: { forceMonoIcon: true },
					});
				}),
			],
		},
	},
} satisfies StoryObj<typeof MkUserSetupDialog>;
