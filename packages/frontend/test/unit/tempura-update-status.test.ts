/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';

const { fetchInstanceMock, instanceState } = vi.hoisted(() => ({
	fetchInstanceMock: vi.fn(() => Promise.resolve()),
	instanceState: {
		tempuraUpdate: {
			status: 'unknown',
			currentVersion: '2.0.33',
			latestVersion: null,
			releaseUrl: null,
			checkedAt: null,
		},
	},
}));

vi.mock('@/instance.js', async (importOriginal) => {
	const actual = await importOriginal() as Record<string, unknown>;
	const { reactive } = await import('vue');
	return {
		...actual,
		fetchInstance: fetchInstanceMock,
		instance: reactive(instanceState),
	};
});

vi.mock('@/i18n.js', () => ({
	i18n: {
		ts: {
			_misskeyTempura: {
				updateUnknown: 'Could not check Misskey-tempura update status',
			},
		},
	},
}));

import MkTempuraUpdateStatus from '@/components/MkTempuraUpdateStatus.vue';

afterEach(() => {
	cleanup();
	fetchInstanceMock.mockClear();
});

describe('MkTempuraUpdateStatus', () => {
	test('表示時にキャッシュを無視して meta を再取得する', async () => {
		const { findByText } = render(MkTempuraUpdateStatus);

		expect(fetchInstanceMock).toHaveBeenCalledExactlyOnceWith(true);
		await findByText('Could not check Misskey-tempura update status');
	});
});
