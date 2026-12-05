/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
/* eslint-disable import/no-default-export */
import type { StoryObj } from '@storybook/vue3';
import MkLlmUsageCounters from '@tempura/frontend/components/MkLlmUsageCounters.vue';

const counters = {
	requests: '123',
	successes: '120',
	failures: '3',
	tokens: {
		input: { value: '12345', samples: '120' },
		output: { value: '23456', samples: '120' },
		thinking: { value: '1000', samples: '40' },
		cached: { value: '500', samples: '30' },
		total: { value: '35801', samples: '120' },
	},
};

export const Default = {
	render(args) {
		return {
			components: { MkLlmUsageCounters },
			setup() {
				return { args };
			},
			template: '<MkLlmUsageCounters v-bind="args"/>',
		};
	},
	args: {
		counters,
	},
} satisfies StoryObj<typeof MkLlmUsageCounters>;

export const Compact = {
	...Default,
	args: {
		...Default.args,
		compact: true,
	},
} satisfies StoryObj<typeof MkLlmUsageCounters>;
