/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { afterEach, expect, test, vi } from 'vitest';
import { computed, ref } from 'vue';
import type { DirectiveBinding } from 'vue';
import type { Note } from 'misskey-js/entities.js';
import type { MisskeyEntity } from '@/utility/paginator.js';
import MkPagination from '@/components/MkPagination.vue';
import { misskeyApi } from '@/utility/misskey-api.js';
import { Paginator } from '@/utility/paginator.js';

vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: vi.fn() }));
vi.mock('@/preferences.js', () => ({ prefer: { s: {}, r: { enableInfiniteScroll: { value: true } } } }));
vi.mock('@/os.js', () => ({}));
vi.mock('@/components/MkPaginationControl.vue', () => ({ default: {} }));
vi.mock('@/components/MkPullToRefresh.vue', () => ({ default: {} }));
vi.mock('@/components/MkButton.vue', async () => {
	const { defineComponent, h } = await import('vue');
	return {
		default: defineComponent({
			setup: (_, { slots }) => () => h('button', slots.default?.()),
		}),
	};
});

const notes = (start: number, count: number): Note[] => Array.from({ length: count }, (_, i) => ({
	id: String(start + i).padStart(4, '0'),
	createdAt: '2026-01-01T00:00:00Z',
} as Note));

test('retained IDs track queue eviction and release even at a constant queue size', () => {
	const paginator = new Paginator('antennas/notes', {});
	paginator.prepend(notes(0, 1)[0]);
	for (const note of notes(1, 101)) paginator.enqueue(note);
	expect(paginator.queuedAheadItemsDropped.value).toBe(true);
	expect(paginator.getRetainedIds().size).toBe(101);
	expect(paginator.getRetainedIds().has('0000')).toBe(true);
	expect(paginator.getRetainedIds().has('0001')).toBe(false);
	expect(paginator.getRetainedIds().has('0101')).toBe(true);

	paginator.releaseQueue();
	expect(paginator.queuedAheadItemsDropped.value).toBe(false);
	expect(paginator.getRetainedIds().size).toBe(30);
	expect(paginator.getRetainedIds().has('0000')).toBe(false);
	expect(paginator.getRetainedIds().has('0101')).toBe(true);
});

test('queue release can skip trimming after a resync merge', () => {
	const paginator = new Paginator('antennas/notes', {});
	paginator.items.value = notes(1, 30).toReversed();
	paginator.enqueue(notes(31, 1)[0]);

	paginator.releaseQueue({ trim: false });
	expect(paginator.items.value).toHaveLength(31);
	expect(paginator.items.value[0].id).toBe('0031');
});

test('queue release keeps newest items when queued responses arrive out of order', () => {
	const paginator = new Paginator('antennas/notes', {});
	for (const note of notes(36, 5)) paginator.enqueue(note);
	for (const note of notes(1, 35)) paginator.enqueue(note);

	paginator.releaseQueue();
	expect(paginator.items.value.map(item => item.id)).toEqual(
		Array.from({ length: 30 }, (_, i) => String(40 - i).padStart(4, '0')),
	);
});

test('queue release sorts the whole merged list when an older response arrives after newer items', () => {
	const paginator = new Paginator('antennas/notes', {});
	paginator.items.value = notes(46, 25).toReversed();
	for (const note of notes(16, 25)) paginator.enqueue(note);

	paginator.releaseQueue();
	expect(paginator.items.value.map(item => item.id)).toEqual(
		[...notes(46, 25).toReversed(), ...notes(36, 5).toReversed()].map(item => item.id),
	);
});

test('newer fetches return their fetched count', async () => {
	const api = vi.mocked(misskeyApi);
	api.mockReset();
	api.mockResolvedValueOnce([] as never);
	api.mockResolvedValueOnce(notes(1, 2) as never);

	const paginator = new Paginator('notes/custom-timeline', {});
	await paginator.init();
	await expect(paginator.fetchNewer()).resolves.toBe(2);
});

test('newer fetches without a cursor keep the endpoint’s newest-first order', async () => {
	const api = vi.mocked(misskeyApi);
	api.mockReset();
	api.mockResolvedValueOnce([] as never);
	api.mockResolvedValueOnce(notes(1, 3).toReversed() as never);

	const paginator = new Paginator('notes/custom-timeline', {});
	await paginator.init();
	await paginator.fetchNewer();
	expect(paginator.items.value.map(item => item.id)).toEqual(['0003', '0002', '0001']);
});

test('newer fetches can keep a descending sinceId response order', async () => {
	const api = vi.mocked(misskeyApi);
	api.mockReset();
	api.mockResolvedValueOnce(notes(1, 1) as never);
	api.mockResolvedValueOnce(notes(2, 2).toReversed() as never);

	const paginator = new Paginator('roles/notes', { sinceIdResponseOrder: 'descending' });
	await paginator.init();
	await paginator.fetchNewer();
	expect(paginator.items.value.map(item => item.id)).toEqual(['0003', '0002', '0001']);
});

test('empty newer fetches can use a date cursor when enabled', async () => {
	const api = vi.mocked(misskeyApi);
	api.mockReset();
	api.mockResolvedValue([] as never);

	const paginator = new Paginator('notes/custom-timeline', { useDateCursorWhenEmpty: true });
	await paginator.init();
	const initData = api.mock.calls[0][1] as { sinceDate?: number };
	expect(initData.sinceDate).toBeUndefined();

	await paginator.fetchNewer();
	const newerData = api.mock.calls[1][1] as { sinceId?: string; sinceDate?: number };
	expect(newerData.sinceId).toBeUndefined();
	expect(typeof newerData.sinceDate).toBe('number');
});

test('newer fetches can trim the list to the retained window', async () => {
	const api = vi.mocked(misskeyApi);
	api.mockReset();
	api.mockResolvedValueOnce(notes(1, 15) as never);
	api.mockResolvedValueOnce(notes(16, 25) as never);

	const paginator = new Paginator('notes/custom-timeline', {});
	await paginator.init();
	await paginator.fetchNewer({ trim: true });
	expect(paginator.items.value).toHaveLength(30);
	expect(paginator.items.value[0].id).toBe('0040');
	expect(paginator.items.value.at(-1)?.id).toBe('0011');
	expect(paginator.canFetchOlder.value).toBe(true);
});

test('newer fetches with trim keep the newest items when responses arrive out of order', async () => {
	const api = vi.mocked(misskeyApi);
	api.mockReset();
	const olderResponse = Promise.withResolvers<Note[]>();
	api.mockResolvedValueOnce(notes(1, 15) as never)
		.mockReturnValueOnce(olderResponse.promise as never)
		.mockResolvedValueOnce(notes(51, 10) as never);

	const paginator = new Paginator('notes/custom-timeline', {});
	await paginator.init();
	const olderFetch = paginator.fetchNewer({ trim: true });
	paginator.unshiftItems(notes(41, 10), false);
	await paginator.fetchNewer({ trim: true });

	olderResponse.resolve(notes(16, 25) as never);
	await olderFetch;

	expect(paginator.items.value).toHaveLength(30);
	expect(paginator.items.value.map(item => item.id)).toEqual(
		Array.from({ length: 30 }, (_, i) => String(60 - i).padStart(4, '0')),
	);
});

test('newer fetches keep accumulating without trim', async () => {
	const api = vi.mocked(misskeyApi);
	api.mockReset();
	api.mockResolvedValueOnce(notes(1, 15) as never);
	api.mockResolvedValueOnce(notes(16, 25) as never);

	const paginator = new Paginator('notes/custom-timeline', {});
	await paginator.init();
	await paginator.fetchNewer();
	expect(paginator.items.value).toHaveLength(40);
	expect(paginator.items.value[0].id).toBe('0040');
	expect(paginator.items.value.at(-1)?.id).toBe('0015');
});

const api = vi.mocked(misskeyApi);
const rateLimitError = { status: 429, code: 'RATE_LIMIT_EXCEEDED' };

function page(id: string): MisskeyEntity[] {
	return [{ id, createdAt: '2026-01-01T00:00:00Z' }];
}

afterEach(() => {
	cleanup();
	api.mockReset();
});

test.each(['newest', 'oldest'] as const)('MkPagination ignores a queued appearance callback after 429 and resumes after a manual retry (%s first)', async (order) => {
	api.mockResolvedValueOnce(page('04')).mockRejectedValueOnce(rateLimitError).mockResolvedValueOnce(page('03')).mockResolvedValueOnce(page('02'));
	const paginator = new Paginator('notes/search-by-tag', { order, params: { tag: 'test' } });
	const appear = vi.fn<(_element: HTMLElement, binding: DirectiveBinding<(() => void) | null>) => void>();
	const view = render(MkPagination, {
		props: { paginator, direction: order === 'oldest' ? 'up' : 'down' },
		global: {
			directives: { appear: { mounted: appear } },
			stubs: { MkLoading: true, MkError: true, MkResult: true },
		},
	});

	await view.findByRole('button');
	const loadOnAppear = appear.mock.lastCall?.[1].value;
	expect(loadOnAppear).toBeTypeOf('function');
	loadOnAppear?.();

	await waitFor(() => {
		expect(paginator.fetchOlderFailed.value).toBe(true);
		expect(appear.mock.lastCall?.[1].value).toBeNull();
	});
	// The throttled directive can still invoke the callback from the unmounted button.
	loadOnAppear?.();
	expect(api).toHaveBeenCalledTimes(2);
	await fireEvent.click(view.getByRole('button'));

	await waitFor(() => {
		expect(paginator.fetchOlderFailed.value).toBe(false);
		expect(appear.mock.lastCall?.[1].value).toBeTypeOf('function');
	});
	expect(api).toHaveBeenNthCalledWith(3, 'notes/search-by-tag', expect.objectContaining({ untilId: '04' }));
	appear.mock.lastCall?.[1].value?.();
	await waitFor(() => expect(paginator.items.value.map(item => item.id)).toEqual(
		order === 'oldest' ? ['02', '03', '04'] : ['04', '03', '02'],
	));
	expect(api).toHaveBeenNthCalledWith(4, 'notes/search-by-tag', expect.objectContaining({ untilId: '03' }));
});

test.each([
	{ method: 'fetchOlder', direction: 'older', loading: 'fetchingOlder', canFetch: 'canFetchOlder' },
	{ method: 'fetchNewer', direction: 'newer', loading: 'fetchingNewer', canFetch: 'canFetchNewer' },
] as const)('ignores a previous tab’s late 429 from $method', async ({ method, direction, loading, canFetch }) => {
	const tag = ref('old');
	const paginator = new Paginator('notes/search-by-tag', {
		computedParams: computed(() => ({ tag: tag.value })),
		initialDirection: direction,
	});
	const previousPage = Promise.withResolvers<MisskeyEntity[]>();
	const currentPage = Promise.withResolvers<MisskeyEntity[]>();
	api.mockResolvedValueOnce(page('02')).mockReturnValueOnce(previousPage.promise)
		.mockResolvedValueOnce(page('04')).mockReturnValueOnce(currentPage.promise);
	await paginator.init();
	const previousFetch = paginator[method]();

	tag.value = 'new';
	await paginator.reload();
	expect(paginator[loading].value).toBe(false);
	const currentFetch = paginator[method]();
	expect(api).toHaveBeenNthCalledWith(4, 'notes/search-by-tag', expect.objectContaining({ tag: 'new' }));

	previousPage.reject(rateLimitError);
	await previousFetch;
	expect(paginator.fetchOlderFailed.value).toBe(false);
	expect(paginator[loading].value).toBe(true);
	expect(paginator[canFetch].value).toBe(true);
	expect(paginator.items.value).toEqual(page('04'));

	currentPage.resolve(page(direction === 'older' ? '03' : '05'));
	await currentFetch;
	expect(paginator[loading].value).toBe(false);
	expect(paginator.items.value.map(item => item.id)).toEqual(direction === 'older' ? ['04', '03'] : ['05', '04']);
});

test.each(['fetchOlder', 'fetchNewer'] as const)('ignores a successful %s response from a previous tab', async (method) => {
	const paginator = new Paginator('notes/search-by-tag', { params: { tag: 'test' } });
	const previousPage = Promise.withResolvers<MisskeyEntity[]>();
	api.mockResolvedValueOnce(page('02')).mockReturnValueOnce(previousPage.promise).mockResolvedValueOnce(page('04'));
	await paginator.init();
	const previousFetch = method === 'fetchNewer' ? paginator.fetchNewer({ toQueue: true }) : paginator.fetchOlder();
	await paginator.reload();

	previousPage.resolve(page('03'));
	await previousFetch;
	expect(paginator.items.value).toEqual(page('04'));
	expect(paginator.queuedAheadItemsCount.value).toBe(0);
});

test.each(['resolve', 'reject'] as const)('ignores a stale init when the previous request completes with %s', async (settle) => {
	const paginator = new Paginator('notes/search-by-tag', { params: { tag: 'test' } });
	const previousPage = Promise.withResolvers<MisskeyEntity[]>();
	const currentPage = Promise.withResolvers<MisskeyEntity[]>();
	api.mockReturnValueOnce(previousPage.promise).mockReturnValueOnce(currentPage.promise);
	const previousInit = paginator.init();
	const currentInit = paginator.reload();

	if (settle === 'resolve') {
		previousPage.resolve(page('02'));
	} else {
		previousPage.reject(rateLimitError);
	}
	await previousInit;
	expect(paginator.fetching.value).toBe(true);
	expect(paginator.error.value).toBe(false);
	expect(paginator.items.value).toEqual([]);

	currentPage.resolve(page('04'));
	await currentInit;
	expect(paginator.fetching.value).toBe(false);
	expect(paginator.items.value).toEqual(page('04'));
});
