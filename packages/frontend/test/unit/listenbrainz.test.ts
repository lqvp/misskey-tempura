/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, assert, describe, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { effectScope, ref } from 'vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import XListenBrainz from '@tempura/frontend/pages/user/index.listenbrainz.vue';
import WidgetListenBrainz from '@tempura/frontend/widgets/WidgetListenBrainz.vue';
import { useListenBrainzNowPlaying } from '@tempura/frontend/composables/use-listenbrainz.js';
import {
	fetchSharedListenBrainzPlayingNow,
	listenBrainzPlayingNowCacheKey,
	normalizeListenBrainzMetadataLookupResponse,
	normalizeListenBrainzPlayingNowResponse,
} from '@tempura/frontend/utility/listenbrainz.js';

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'Content-Type': 'application/json' },
	});
}

function playingNowBody(trackMetadata: Record<string, unknown> = {}) {
	return {
		payload: {
			count: 1,
			listens: [{
				playing_now: true,
				track_metadata: {
					track_name: 'track',
					artist_name: 'artist',
					...trackMetadata,
				},
			}],
		},
	};
}

function playingNowCalls(fetchSpy: { mock: { calls: unknown[][] } }, username: string) {
	return fetchSpy.mock.calls.filter(([url]) => String(url).includes(`/user/${username}/playing-now`));
}

describe('ListenBrainz client', () => {
	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	test('normalizes playing-now responses from the listens envelope', () => {
		const normalized = normalizeListenBrainzPlayingNowResponse({
			payload: {
				count: 0,
				listens: [{
					playing_now: true,
					track_metadata: { track_name: 'track' },
				}],
			},
		});

		assert.deepStrictEqual(normalized, {
			playingNow: true,
			trackMetadata: { track_name: 'track' },
		});
		assert.isNull(normalizeListenBrainzPlayingNowResponse({ payload: { count: 1, listens: [] } }));
		assert.isNull(normalizeListenBrainzPlayingNowResponse({ payload: {} }));
	});

	test('normalizes metadata lookup responses and sanitizes fallback URLs', () => {
		const normalized = normalizeListenBrainzMetadataLookupResponse({
			recording_name: 'canonical track',
			artist_credit_name: 'canonical artist',
			release_mbid: 'release-id',
			recording_mbid: 'recording-id',
		});

		assert.deepStrictEqual(normalized, {
			title: 'canonical track',
			artist: 'canonical artist',
			imageUrl: 'https://coverartarchive.org/release/release-id/front-250',
			musicbrainzUrl: 'https://musicbrainz.org/recording/recording-id',
			listenbrainzUrl: 'https://listenbrainz.org/player?recording_mbids=recording-id',
		});

		const fallback = normalizeListenBrainzMetadataLookupResponse({
			recording_name: 'track',
			artist_credit_name: 'artist',
			additional_info: { origin_url: 'javascript:alert(1)' },
		});
		assert.strictEqual(fallback?.musicbrainzUrl, '#');
		assert.strictEqual(fallback?.listenbrainzUrl, '#');
		assert.isNull(normalizeListenBrainzMetadataLookupResponse({}));
	});

	test('shares simultaneous playing-now requests by username cache key', async () => {
		assert.notStrictEqual(listenBrainzPlayingNowCacheKey('cache user'), listenBrainzPlayingNowCacheKey('cache%20user'));

		let resolveRequest: ((response: Response) => void) | undefined;
		const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(() => new Promise<Response>((resolve) => {
			resolveRequest = resolve;
		}));

		const first = fetchSharedListenBrainzPlayingNow('cache user');
		const second = fetchSharedListenBrainzPlayingNow('cache user');

		assert.strictEqual(first, second);
		assert.strictEqual(playingNowCalls(fetchSpy, 'cache%20user').length, 1);

		resolveRequest?.(jsonResponse(playingNowBody({ track_name: 'cache track' })));
		assert.strictEqual((await first)?.trackMetadata.track_name, 'cache track');

		const third = fetchSharedListenBrainzPlayingNow('cache user');
		assert.notStrictEqual(third, first);
		assert.strictEqual(playingNowCalls(fetchSpy, 'cache%20user').length, 2);
		resolveRequest?.(jsonResponse({ payload: { listens: [] } }));
		await third;
	});
});

describe('useListenBrainzNowPlaying', () => {
	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	test('manages loading, data, and error state', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		vi.spyOn(window, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes('/user/state-ok/playing-now')) {
				return jsonResponse(playingNowBody({ track_name: 'state track' }));
			}
			if (url.includes('/user/state-error/playing-now')) {
				return jsonResponse({}, 500);
			}
			return jsonResponse({}, 404);
		});

		const username = ref('state-ok');
		const scope = effectScope();
		const state = scope.run(() => useListenBrainzNowPlaying(username))!;

		assert.isTrue(state.fetching.value);
		await waitFor(() => assert.isFalse(state.fetching.value));
		assert.isTrue(state.playingNow.value);
		assert.strictEqual(state.trackMetadata.value?.track_name, 'state track');
		assert.isNull(state.error.value);

		username.value = 'state-error';
		await waitFor(() => assert.ok(state.error.value instanceof Error));
		assert.isFalse(state.fetching.value);
		assert.isFalse(state.playingNow.value);
		assert.isNull(state.trackMetadata.value);

		scope.stop();
	});
});

describe('XListenBrainz', () => {
	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	test('sanitizes origin_url and encodes the username', async () => {
		const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes('/metadata/lookup')) {
				return jsonResponse({});
			}
			if (url.includes('/user/a%20b/playing-now')) {
				return jsonResponse(playingNowBody({
					additional_info: { origin_url: 'javascript:alert(1)' },
				}));
			}
			return jsonResponse({}, 404);
		});

		const result = render(XListenBrainz, {
			props: { user: { id: 'x', listenbrainz: 'a b' } as any },
			global: { components, directives },
		});

		await waitFor(() => {
			assert.match(result.container.textContent ?? '', /track/);
		});

		assert.ok(fetchSpy.mock.calls.some(([url]) => String(url).includes('/user/a%20b/playing-now')));
		for (const anchor of result.container.querySelectorAll('a')) {
			assert.strictEqual(anchor.getAttribute('href'), '#');
		}
	});
});

describe('WidgetListenBrainz', () => {
	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	test('fetches playing-now and refreshes it manually', async () => {
		const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes('/user/widget-user/playing-now')) {
				return jsonResponse(playingNowBody({
					additional_info: { origin_url: 'https://example.com/track' },
				}));
			}
			return jsonResponse({}, 404);
		});

		const result = render(WidgetListenBrainz, {
			props: {
				widget: {
					id: 'listenbrainz-widget',
					data: {
						userId: 'widget-user',
						noteFormat: '{artist_name} - {track_name}',
						refreshIntervalSec: 0,
					},
				},
			} as any,
			global: { components, directives },
		});

		await waitFor(() => {
			assert.match(result.container.textContent ?? '', /artist - track/);
		});
		assert.strictEqual(playingNowCalls(fetchSpy, 'widget-user').length, 1);

		const refreshButton = result.container.querySelector('.ti-refresh')?.closest('button');
		assert.exists(refreshButton);
		await fireEvent.click(refreshButton!);

		await waitFor(() => {
			assert.strictEqual(playingNowCalls(fetchSpy, 'widget-user').length, 2);
		});
	});
});
