/*
 * SPDX-FileCopyrightText: chan-mai
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
/* eslint-disable import/no-default-export */
 
import { action } from 'storybook/actions';
import { HttpResponse, http } from 'msw';
import { ref } from 'vue';
import { commonHandlers } from '../../.storybook/mocks.js';
import MkMonoIconPicker from './MkMonoIconPicker.vue';
import type { StoryObj } from '@storybook/vue3';

const paletteColors = [
	'#f2d6d6', '#f2e3d6', '#f2f0d6', '#e3f2d6',
	'#d6f2dc', '#d6f2ef', '#d6e3f2', '#dcd6f2',
	'#ecd6f2', '#f2d6e9', '#f2d6dc', '#e8e3dc',
];

const paletteHandlers = [
	...commonHandlers,
	http.post('/api/i/mono-icon-palette', () => {
		return HttpResponse.json({ colors: paletteColors, initial: paletteColors[0] });
	}),
];

export const Default = {
	render(args) {
		return {
			components: {
				MkMonoIconPicker,
			},
			setup() {
				const value = ref<string | null>(args.modelValue ?? null);
				const onUpdateModelValue = (v: string) => {
					value.value = v;
					action('update:modelValue')(v);
				};
				return {
					args,
					value,
					onUpdateModelValue,
				};
			},
			computed: {
				events() {
					return {
						userSelect: action('userSelect'),
						apply: action('apply'),
						busyChange: action('busyChange'),
					};
				},
			},
			template: '<MkMonoIconPicker v-bind="args" :model-value="value" @update:model-value="onUpdateModelValue" v-on="events" />',
		};
	},
	args: {
	},
	parameters: {
		layout: 'centered',
		msw: {
			handlers: paletteHandlers,
		},
	},
} satisfies StoryObj<typeof MkMonoIconPicker>;

export const Selecting = {
	...Default,
	args: {
		...Default.args,
		modelValue: '#d6e3f2',
	},
} satisfies StoryObj<typeof MkMonoIconPicker>;

export const Applying = {
	...Default,
	args: {
		...Default.args,
		applying: true,
	},
} satisfies StoryObj<typeof MkMonoIconPicker>;
