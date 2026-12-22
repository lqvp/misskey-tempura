/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/vue';
import MkStreamingNotesTimeline from '@/components/MkStreamingNotesTimeline.vue';
import MkStreamingNotificationsTimeline from '@/components/MkStreamingNotificationsTimeline.vue';
import { misskeyApi } from '@/utility/misskey-api.js';

const mocks = vi.hoisted(() => ({
	intervalCallbacks: [] as Array<() => unknown>,
	globalEventHandlers: new Map<string, (...args: any[]) => void>(),
	scrollContainer: null as {
		scrollTop: number;
		offsetTop: number;
		addEventListener: ReturnType<typeof vi.fn>;
		removeEventListener: ReturnType<typeof vi.fn>;
	} | null,
}));

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: vi.fn(),
}));

vi.mock('@/preferences.js', async () => {
	const { ref } = await import('vue');
	return {
		prefer: {
			s: {
				enablePullToRefresh: false,
				animation: false,
				enableInfiniteScroll: false,
				useGroupedNotifications: false,
				pollingInterval: 3,
			},
			r: {
				aiTlFilterEnabled: ref(false),
				openaiToken: ref(''),
				openaiModel: ref(''),
				openaiBaseUrl: ref(''),
				aiTlFilterPrompt: ref(''),
				aiTlFilterTriggerWords: ref(''),
				aiTlFilterUseBio: ref(false),
			},
		},
	};
});

vi.mock('@/store.js', () => ({
	store: {
		s: { realtimeMode: false },
	},
}));

vi.mock('@/i18n.js', () => ({
	i18n: {
		ts: {
			noNotifications: 'noNotifications',
			noNotes: 'noNotes',
			newNote: 'newNote',
			loadMore: 'loadMore',
		},
	},
}));

vi.mock('@/stream.js', () => ({
	useStream: vi.fn(() => null),
}));

vi.mock('@/timelines.js', () => ({
	customTimelineFileFilter: () => 'all',
	customTimelineRenoteFilter: () => 'all',
	customTimelineReplyFilter: () => 'all',
}));

vi.mock('@/utility/sound.js', () => ({
	playMisskeySfx: vi.fn(),
	playMisskeySfxFile: vi.fn(),
}));

vi.mock('@/i.js', () => ({
	$i: null,
}));

vi.mock('@/instance.js', () => ({
	instance: { notesPerOneAd: 0 },
}));

vi.mock('@/di.js', () => ({
	DI: { inChannel: Symbol('inChannel') },
}));

vi.mock('@/events.js', () => ({
	globalEvents: { emit: vi.fn() },
	useGlobalEvent: vi.fn((name: string, handler: (...args: any[]) => void) => {
		mocks.globalEventHandlers.set(name, handler);
	}),
}));

vi.mock('@/utility/tempura-script/ai-tl-filter/index.js', () => ({
	observeAiTlFilterNote: vi.fn(),
}));

vi.mock('@/utility/timeline-date-separate.js', () => ({
	isSeparatorNeeded: () => false,
	getSeparatorInfo: () => null,
}));

vi.mock('@@/js/use-interval.js', () => ({
	useInterval: vi.fn((fn: () => void) => {
		mocks.intervalCallbacks.push(fn);
		return () => {};
	}),
}));

vi.mock('@@/js/scroll.js', () => ({
	getScrollContainer: () => mocks.scrollContainer,
	scrollToTop: vi.fn(),
}));

vi.mock('@/components/MkNotification.vue', async () => {
	const { defineComponent, h } = await import('vue');
	return {
		default: defineComponent({
			props: ['notification'],
			setup(props) {
				return () => h('div', { class: 'notification-stub' }, props.notification?.id);
			},
		}),
	};
});

vi.mock('@/components/MkNote.vue', async () => {
	const { defineComponent, h } = await import('vue');
	return { default: defineComponent({ setup: () => () => h('div') }) };
});

vi.mock('@/components/MkAntennaMatchReason.vue', async () => {
	const { defineComponent, h } = await import('vue');
	return { default: defineComponent({ setup: () => () => h('div') }) };
});

vi.mock('@/components/MkButton.vue', async () => {
	const { defineComponent, h } = await import('vue');
	return { default: defineComponent({ setup: () => () => h('div') }) };
});

vi.mock('@/components/MkPullToRefresh.vue', async () => {
	const { defineComponent, h } = await import('vue');
	return { default: defineComponent({ setup: () => () => h('div') }) };
});

function notification(id: string, createdAt: string) {
	return { id, createdAt, type: 'follow' };
}

function note(id: string, createdAt: string) {
	return { id, createdAt, userId: 'author', visibility: 'public' };
}

describe('MkStreamingNotificationsTimeline polling', () => {
	beforeEach(() => {
		mocks.intervalCallbacks.length = 0;
		mocks.globalEventHandlers.clear();
		mocks.scrollContainer = {
			scrollTop: 0,
			offsetTop: 0,
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
		};
		vi.mocked(misskeyApi).mockReset();
	});

	afterEach(() => {
		cleanup();
		mocks.intervalCallbacks.length = 0;
		mocks.globalEventHandlers.clear();
		mocks.scrollContainer = null;
	});

	test('does not trim items when scrolled away while the poll response is pending', async () => {
		const api = vi.mocked(misskeyApi);
		const initial = Array.from({ length: 60 }, (_, i) => notification(`item-${60 - i}`, '2026-01-01T00:00:00.000Z'));
		api.mockResolvedValueOnce(initial as never);

		const view = render(MkStreamingNotificationsTimeline, {
			global: {
				stubs: { MkLoading: true, MkError: true, MkResult: true },
				directives: { appear: {} },
			},
		});

		await waitFor(() => {
			expect(view.container.querySelectorAll('[data-scroll-anchor]')).toHaveLength(60);
		});
		expect(mocks.intervalCallbacks).toHaveLength(1);

		const delayed = Promise.withResolvers<unknown>();
		api.mockReturnValueOnce(delayed.promise as never);
		const pollPromise = Promise.resolve(mocks.intervalCallbacks[0]!());
		expect(api).toHaveBeenCalledTimes(2);

		mocks.scrollContainer!.scrollTop = 500;
		delayed.resolve(Array.from({ length: 5 }, (_, i) => notification(`new-${i + 1}`, '2026-01-01T00:01:00.000Z')));
		await pollPromise;

		await waitFor(() => {
			expect(view.container.querySelectorAll('[data-scroll-anchor]')).toHaveLength(65);
		});
		expect(view.container.querySelector('[data-scroll-anchor="item-35"]')).not.toBeNull();
		expect(view.container.querySelector('[data-scroll-anchor="new-5"]')).not.toBeNull();
	});
});

describe('MkStreamingNotesTimeline polling', () => {
	beforeEach(() => {
		mocks.intervalCallbacks.length = 0;
		mocks.globalEventHandlers.clear();
		mocks.scrollContainer = {
			scrollTop: 0,
			offsetTop: 0,
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
		};
		vi.mocked(misskeyApi).mockReset();
	});

	afterEach(() => {
		cleanup();
		mocks.intervalCallbacks.length = 0;
		mocks.globalEventHandlers.clear();
		mocks.scrollContainer = null;
	});

	test('queues new notes instead of trimming items when scrolled away while the poll response is pending', async () => {
		const api = vi.mocked(misskeyApi);
		const initial = Array.from({ length: 60 }, (_, i) => note(`item-${60 - i}`, '2026-01-01T00:00:00.000Z'));
		api.mockResolvedValueOnce(initial as never);

		const view = render(MkStreamingNotesTimeline, {
			props: { src: 'home' },
			global: {
				stubs: { MkLoading: true, MkError: true, MkResult: true, MkAd: true },
				directives: { appear: {} },
			},
		});

		await waitFor(() => {
			expect(view.container.querySelectorAll('[data-scroll-anchor]')).toHaveLength(60);
		});
		expect(mocks.intervalCallbacks).toHaveLength(1);

		const delayed = Promise.withResolvers<unknown>();
		api.mockReturnValueOnce(delayed.promise as never);
		const pollPromise = Promise.resolve(mocks.intervalCallbacks[0]!());
		expect(api).toHaveBeenCalledTimes(2);

		mocks.scrollContainer!.scrollTop = 500;
		delayed.resolve(Array.from({ length: 5 }, (_, i) => note(`new-${i + 1}`, '2026-01-01T00:01:00.000Z')));
		await pollPromise;

		await waitFor(() => {
			expect(view.getByText('newNote')).not.toBeNull();
		});
		expect(view.container.querySelectorAll('[data-scroll-anchor]')).toHaveLength(60);
		expect(view.container.querySelector('[data-scroll-anchor="item-35"]')).not.toBeNull();
	});
});
