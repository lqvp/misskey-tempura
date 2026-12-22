/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/vue';
import { nextTick } from 'vue';
import type * as Misskey from 'misskey-js';
import { directives } from '@/directives/index.js';
import { i18n } from '@/i18n.js';

const mocks = vi.hoisted(() => ({
	api: vi.fn(),
	post: vi.fn(() => Promise.resolve()),
	alert: vi.fn(() => Promise.resolve()),
}));

vi.mock('@/os.js', () => ({
	post: mocks.post,
	alert: mocks.alert,
}));

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: mocks.api,
}));

vi.mock('@/i.js', () => ({
	$i: { id: 'me' },
}));

vi.mock('@/local-storage.js', () => ({
	miLocalStorage: {
		getItem: () => null,
		setItem: vi.fn(),
	},
}));

vi.mock('@/page.js', () => ({
	definePage: vi.fn(),
}));

vi.mock('@/components/MkSwitch.vue', async () => {
	const { defineComponent, h } = await import('vue');
	return {
		default: defineComponent({
			name: 'MkSwitchStub',
			props: {
				modelValue: Boolean,
				disabled: Boolean,
			},
			emits: ['update:modelValue'],
			setup(props, { emit }) {
				return h('button', {
					type: 'button',
					'data-testid': 'include-followers-switch',
					disabled: props.disabled,
					onClick: () => emit('update:modelValue', !props.modelValue),
				}, 'switch');
			},
		}),
	};
});

vi.mock('@/components/MkButton.vue', async () => {
	const { defineComponent, h } = await import('vue');
	return {
		default: defineComponent({
			name: 'MkButtonStub',
			props: {
				disabled: Boolean,
				primary: Boolean,
			},
			emits: ['click'],
			setup(props, { slots, emit }) {
				return () => h('button', {
					type: 'button',
					disabled: props.disabled,
					onClick: () => emit('click'),
				}, slots.default?.());
			},
		}),
	};
});

vi.mock('@/components/MkInfo.vue', async () => {
	const { defineComponent, h } = await import('vue');
	return {
		default: defineComponent({
			name: 'MkInfoStub',
			setup(_, { slots }) {
				return () => h('div', slots.default?.());
			},
		}),
	};
});

import AnnualRecapPage from '@/pages/settings/annual-recap.vue';

const stats = {
	notesCount: 1,
	activeDays: 1,
	longestStreak: 1,
	months: Array<number>(12).fill(0),
	hourlyPosts: Array<number>(24).fill(0),
	tag: null,
	reactions: [],
	receivedReactions: [],
	totalReceivedReactions: 0,
	busiestDay: null,
	mostRenoted: null,
	mostReacted: null,
	mostReplied: null,
};

const previewImage = {
	generatedAt: '2024-12-15T00:00:00.000Z',
	timeZone: 'UTC',
	previewDataUrl: 'data:image/png;base64,AA==',
	previewHash: 'a'.repeat(64),
	stale: false,
};

const committedImage = {
	file: { id: 'file1' },
	generatedAt: '2024-12-15T00:00:01.000Z',
	timeZone: 'UTC',
	downloadUrl: 'https://example.test/files/download/recap/key',
	stale: false,
};

function response(image: unknown): Misskey.entities.IAnnualRecapResponse {
	return {
		available: true,
		asOf: '2024-12-15T00:00:00.000Z',
		stats,
		image,
	} as Misskey.entities.IAnnualRecapResponse;
}

describe('annual recap share', () => {
	test('does not post or keep a committed image when the page changes during commit', async () => {
		const commit = Promise.withResolvers<Misskey.entities.IAnnualRecapResponse>();
		mocks.api.mockImplementation((endpoint: string, data?: { commitImage?: boolean }) => {
			if (endpoint === 'i/annual-recap' && data?.commitImage === true) return commit.promise;
			if (endpoint === 'i/annual-recap') return Promise.resolve(response(previewImage));
			return Promise.resolve();
		});

		const page = render(AnnualRecapPage, {
			global: {
				directives,
				components: {
					SearchMarker: { template: '<div><slot /></div>' },
					MkTime: { template: '<span />' },
					MkLoading: { template: '<div />' },
					MkResult: { template: '<div />' },
				},
			},
		});

		await waitFor(() => {
			expect(mocks.api).toHaveBeenCalledWith('i/annual-recap', expect.objectContaining({ includeFollowers: false }));
		});
		await waitFor(() => {
			expect(page.container.textContent).toContain(i18n.ts._annualRecap.share);
		});
		const shareButton = [...page.container.querySelectorAll('button')].find(button => button.textContent?.includes(i18n.ts._annualRecap.share));
		expect(shareButton).toBeTruthy();
		await fireEvent.click(shareButton!);
		await waitFor(() => {
			expect(mocks.api).toHaveBeenCalledWith('i/annual-recap', expect.objectContaining({ commitImage: true }));
		});

		page.unmount();
		commit.resolve(response(committedImage));
		await commit.promise;
		await nextTick();

		await waitFor(() => {
			expect(mocks.api).toHaveBeenCalledWith('drive/files/delete', { fileId: 'file1' });
		});
		expect(mocks.post).not.toHaveBeenCalled();
		expect(mocks.alert).not.toHaveBeenCalled();
	});
});
