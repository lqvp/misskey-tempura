/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
import type { StoryObj } from '@storybook/vue3';
import { ref } from 'vue';
import MkServerRecommendedPreferences from './MkServerRecommendedPreferences.vue';

export const Default = {
	render: (args) => ({
		components: {
			MkServerRecommendedPreferences,
		},
		setup() {
			const selectedKeys = ref<string[]>(['enableViewedRenotes']);
			return {
				args,
				selectedKeys,
			};
		},
		template: '<MkServerRecommendedPreferences v-bind="args" v-model="selectedKeys"/>',
	}),
	args: {
		entries: [{
			key: 'enableViewedRenotes',
			value: true,
		}, {
			key: 'showInstanceTickerSoftwareName',
			value: true,
		}, {
			key: 'tlDigestCwMode',
			value: 'cwOnly',
		}],
	},
} satisfies StoryObj<typeof MkServerRecommendedPreferences>;

export const Empty = {
	...Default,
	args: {
		entries: [],
	},
} satisfies StoryObj<typeof MkServerRecommendedPreferences>;
