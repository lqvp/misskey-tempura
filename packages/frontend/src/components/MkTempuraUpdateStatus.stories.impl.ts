/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* eslint-disable @typescript-eslint/explicit-function-return-type */
/* eslint-disable import/no-default-export */
import type { StoryObj } from '@storybook/vue3';
import { onBeforeUnmount } from 'vue';
import MkTempuraUpdateStatus from './MkTempuraUpdateStatus.vue';
import { instance } from '@/instance.js';

function story(status: 'latest' | 'outdated' | 'unknown') {
	return {
		render() {
			return {
				components: { MkTempuraUpdateStatus },
				template: '<MkTempuraUpdateStatus/>',
			};
		},
		decorators: [
			() => ({
				setup() {
					const previous = instance.tempuraUpdate;
					instance.tempuraUpdate = {
						status,
						currentVersion: '2.0.30',
						latestVersion: status === 'outdated' ? '2.0.31' : '2.0.30',
						releaseUrl: 'https://github.com/lqvp/misskey-tempura/releases',
						checkedAt: '2026-12-13T00:00:00.000Z',
					};
					onBeforeUnmount(() => {
						instance.tempuraUpdate = previous;
					});
				},
				template: '<story/>',
			}),
		],
		parameters: {
			layout: 'centered',
		},
	} satisfies StoryObj<typeof MkTempuraUpdateStatus>;
}

export const Latest = story('latest');
export const Outdated = story('outdated');
export const Unknown = story('unknown');
