/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/vue';
import { defineComponent, h, nextTick } from 'vue';
import locales from 'i18n';
import { updateI18n } from '@/i18n.js';
import { appearDirective } from '@/directives/appear.js';
import MkVisitorDashboard from '@/components/MkVisitorDashboard.vue';

const { apiMock, instanceMock } = vi.hoisted(() => {
	const instanceMock = {
		enableLongIconUrl: false,
		longIconUrl: null as string | null,
		iconUrl: '/favicon.ico',
		description: 'test instance',
		federation: 'all',
		disableRegistration: false,
		approvalRequiredForSignup: false,
		entranceShowSignup: false,
		entranceShowAnotherInstance: false,
		entranceShowSignin: false,
		entranceShowStats: true,
		entranceShowTimeLine: false,
		clientOptions: {
			showActivitiesForVisitor: true,
			showTimelineForVisitor: true,
		},
		policies: {
			ltlAvailable: false,
		},
	};
	return {
		instanceMock,
		apiMock: vi.fn((endpoint: string) => {
			if (endpoint === 'stats') {
				return Promise.resolve({ originalUsersCount: 1, originalNotesCount: 2 });
			}
			return Promise.resolve({});
		}),
	};
});

vi.mock('@/instance.js', () => ({ instance: instanceMock }));
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: apiMock }));
vi.mock('@/os.js', () => ({ popupAsyncWithDialog: vi.fn() }));
vi.mock('@/ui/_common_/common.js', () => ({ openInstanceMenu: vi.fn() }));
vi.mock('@@/js/config.js', () => ({ instanceName: 'Test Instance' }));

vi.mock('@/components/MkButton.vue', async () => {
	const { defineComponent, h } = await import('vue');
	return {
		__esModule: true,
		default: defineComponent({
			name: 'MkButton',
			setup(_, { slots }) {
				return () => h('button', slots.default?.());
			},
		}),
	};
});

vi.mock('@/components/MkInfo.vue', async () => {
	const { defineComponent, h } = await import('vue');
	return {
		__esModule: true,
		default: defineComponent({
			name: 'MkInfo',
			setup(_, { slots }) {
				return () => h('div', slots.default?.());
			},
		}),
	};
});

vi.mock('@/components/MkNumber.vue', async () => {
	const { defineComponent, h } = await import('vue');
	return {
		__esModule: true,
		default: defineComponent({
			name: 'MkNumber',
			setup() {
				return () => h('span');
			},
		}),
	};
});

vi.mock('@/components/MkStreamingNotesTimeline.vue', async () => {
	const { defineComponent, h } = await import('vue');
	return {
		__esModule: true,
		default: defineComponent({
			name: 'MkStreamingNotesTimeline',
			setup() {
				return () => h('div', { 'data-testid': 'timeline' });
			},
		}),
	};
});

vi.mock('@/components/MkVisitorDashboard.ActiveUsersChart.vue', async () => {
	const { defineComponent, h } = await import('vue');
	return {
		__esModule: true,
		default: defineComponent({
			name: 'XActiveUsersChart',
			setup() {
				return () => h('div', { 'data-testid': 'active-users-chart' });
			},
		}),
	};
});

const MkAStub = defineComponent({
	name: 'MkA',
	setup(_, { slots }) {
		return () => h('a', slots.default?.());
	},
});

type IntersectionObserverCallbackMock = (entries: { isIntersecting: boolean; target: Element }[]) => void;

let intersect: IntersectionObserverCallbackMock | undefined;
let observe: ReturnType<typeof vi.fn>;
let unobserve: ReturnType<typeof vi.fn>;
let disconnect: ReturnType<typeof vi.fn>;

beforeEach(() => {
	updateI18n(locales['ja-JP']);
	intersect = undefined;
	observe = vi.fn();
	unobserve = vi.fn();
	disconnect = vi.fn();
	vi.stubGlobal('IntersectionObserver', class {
		constructor(callback: IntersectionObserverCallbackMock) {
			intersect = callback;
		}
		observe = observe;
		unobserve = unobserve;
		disconnect = disconnect;
	});
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	apiMock.mockClear();
	instanceMock.entranceShowStats = true;
	instanceMock.clientOptions.showActivitiesForVisitor = true;
});

describe('MkVisitorDashboard chart lazy loading', () => {
	test('v-appear が発火するまで ActiveUsersChart を描画しない', async () => {
		const result = render(MkVisitorDashboard, {
			global: {
				directives: { appear: appearDirective },
				components: { MkA: MkAStub },
			},
		});

		await nextTick();
		expect(observe).toHaveBeenCalledOnce();
		expect(result.queryByTestId('active-users-chart')).toBeNull();

		intersect!([{ isIntersecting: true, target: observe.mock.calls[0][0] }]);

		await waitFor(() => {
			expect(result.queryByTestId('active-users-chart')).not.toBeNull();
		});
	});

	test('chart が不要な設定では v-appear を登録せず描画もしない', async () => {
		instanceMock.entranceShowStats = false;
		instanceMock.clientOptions.showActivitiesForVisitor = false;

		const result = render(MkVisitorDashboard, {
			global: {
				directives: { appear: appearDirective },
				components: { MkA: MkAStub },
			},
		});

		await nextTick();
		expect(observe).not.toHaveBeenCalled();
		expect(result.queryByTestId('active-users-chart')).toBeNull();
	});
});
