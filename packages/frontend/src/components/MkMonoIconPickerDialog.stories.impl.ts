/*
 * SPDX-FileCopyrightText: chan-mai
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
/* eslint-disable import/no-default-export */
 
import { action } from 'storybook/actions';
import { HttpResponse, http } from 'msw';
import { commonHandlers } from '../../.storybook/mocks.js';
import MkMonoIconPickerDialog from './MkMonoIconPickerDialog.vue';
import type { StoryObj } from '@storybook/vue3';

const paletteColors = [
	'#f2d6d6', '#f2e3d6', '#f2f0d6', '#e3f2d6',
	'#d6f2dc', '#d6f2ef', '#d6e3f2', '#dcd6f2',
	'#ecd6f2', '#f2d6e9', '#f2d6dc', '#e8e3dc',
];

export const Default = {
	render(args) {
		return {
			components: {
				MkMonoIconPickerDialog,
			},
			setup() {
				return {
					args,
				};
			},
			computed: {
				events() {
					return {
						applied: action('applied'),
						unforced: action('unforced'),
						closed: action('closed'),
					};
				},
			},
			template: '<MkMonoIconPickerDialog v-bind="args" v-on="events" />',
		};
	},
	args: {
	},
	parameters: {
		layout: 'fullscreen',
		msw: {
			handlers: [
				...commonHandlers,
				http.post('/api/i/mono-icon-palette', () => {
					return HttpResponse.json({ colors: paletteColors, initial: paletteColors[0] });
				}),
				http.post('/api/i/apply-mono-icon', async ({ request }) => {
					action('POST /api/i/apply-mono-icon')(await request.json());
					return HttpResponse.json({});
				}),
			],
		},
	},
} satisfies StoryObj<typeof MkMonoIconPickerDialog>;
