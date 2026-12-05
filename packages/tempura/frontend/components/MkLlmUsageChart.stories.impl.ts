/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
/* eslint-disable import/no-default-export */
import type { StoryObj } from '@storybook/vue3';
import MkLlmUsageChart from '@tempura/frontend/components/MkLlmUsageChart.vue';

export const Default = {
	render(args) {
		return {
			components: { MkLlmUsageChart },
			setup() {
				return { args };
			},
			template: '<div style="width: 720px;"><MkLlmUsageChart v-bind="args"/></div>',
		};
	},
	args: {
		daily: [
			{ date: '2026-03-01', counters: { successes: '8', failures: '1' } },
			{ date: '2026-03-02', counters: { successes: '12', failures: '0' } },
			{ date: '2026-03-03', counters: { successes: '5', failures: '2' } },
		],
	},
} satisfies StoryObj<typeof MkLlmUsageChart>;
