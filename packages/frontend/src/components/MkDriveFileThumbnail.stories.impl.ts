/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { StoryObj } from '@storybook/vue3';
import MkDriveFileThumbnail from '@/components/MkDriveFileThumbnail.vue';
import { file } from '@/../.storybook/fakes.js';
export const Default = {
	render(args) {
		return {
			components: {
				MkDriveFileThumbnail,
			},
			setup() {
				return {
					args,
				};
			},
			template: '<MkDriveFileThumbnail v-bind="args" />',
		};
	},
	args: {
		file: file(),
		fit: 'contain',
	},
	parameters: {
		chromatic: {
			// NOTE: ロードが終わるまで待つ
			delay: 3000,
		},
		layout: 'centered',
	},
} satisfies StoryObj<typeof MkDriveFileThumbnail>;
