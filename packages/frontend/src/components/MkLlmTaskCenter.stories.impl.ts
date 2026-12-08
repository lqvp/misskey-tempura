/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
/* eslint-disable import/no-default-export */
import type { StoryObj } from '@storybook/vue3';
import MkLlmTaskCenter from './MkLlmTaskCenter.vue';
import { llmActiveTasks, llmHistory, llmHistoryLoaded } from '@/utility/tempura-script/llm/task-center.js';

export const Default = {
	render(args) {
		return {
			components: {
				MkLlmTaskCenter,
			},
			setup() {
				const createdAt = Date.now() - 1000 * 60 * 5;
				llmActiveTasks.value = [{
					id: 'server:story-running',
					serverJobId: 'story-running',
					mode: 'server',
					purpose: 'note-summary',
					status: 'running',
					createdAt,
					updatedAt: Date.now(),
				}];
				llmHistory.value = [{
					id: 'server:story-succeeded',
					serverJobId: 'story-succeeded',
					mode: 'server',
					purpose: 'post-review',
					status: 'succeeded',
					createdAt,
					updatedAt: createdAt + 1000 * 30,
					model: 'story-model',
					result: {
						choices: [{ message: { content: '**良さそう**です。`code` も表示できます。' } }],
					},
				}];
				llmHistoryLoaded.value = true;
				return {
					args,
				};
			},
			template: '<MkLlmTaskCenter v-bind="args" />',
		};
	},
	args: {},
	parameters: {
		layout: 'fullscreen',
	},
} satisfies StoryObj<typeof MkLlmTaskCenter>;
