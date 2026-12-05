/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, ref, toValue, watch } from 'vue';
import type { MaybeRefOrGetter } from 'vue';
import { safeHttpUrl } from '@@/js/url.js';
import {
	LISTENBRAINZ_FALLBACK_IMAGE_URL,
	fetchListenBrainzMetadataLookup,
	fetchSharedListenBrainzPlayingNow,
	listenBrainzPlayingNowCacheKey,
} from '@tempura/frontend/utility/listenbrainz.js';
import type {
	ListenBrainzPlayingNow,
	ListenBrainzTrackMetadata,
} from '@tempura/frontend/utility/listenbrainz.js';

export type ListenBrainzProfileTrack = {
	title: string;
	artist: string;
	img: string;
	musicbrainzurl: string;
	listenbrainzurl: string;
};

const emptyProfileTrack: ListenBrainzProfileTrack = {
	title: '',
	artist: '',
	img: '',
	musicbrainzurl: '#',
	listenbrainzurl: '#',
};

function logPlayingNowError(err: unknown): void {
	console.error('Failed to fetch ListenBrainz playing-now:', err);
}

export function useListenBrainzNowPlaying(username: MaybeRefOrGetter<string | null | undefined>) {
	const playingNow = ref(false);
	const trackMetadata = ref<ListenBrainzTrackMetadata | null>(null);
	const fetching = ref(true);
	const error = ref<unknown>(null);
	const cacheKey = computed(() => {
		const value = toValue(username);
		return value ? listenBrainzPlayingNowCacheKey(value) : null;
	});

	const refresh = async (): Promise<ListenBrainzPlayingNow | null> => {
		const usernameValue = toValue(username);
		if (!usernameValue) {
			playingNow.value = false;
			trackMetadata.value = null;
			error.value = null;
			fetching.value = false;
			return null;
		}

		const requestCacheKey = listenBrainzPlayingNowCacheKey(usernameValue);
		fetching.value = true;
		error.value = null;

		try {
			const result = await fetchSharedListenBrainzPlayingNow(usernameValue);
			if (cacheKey.value === requestCacheKey) {
				playingNow.value = result != null;
				trackMetadata.value = result?.trackMetadata ?? null;
			}
			return result;
		} catch (err) {
			logPlayingNowError(err);
			if (cacheKey.value === requestCacheKey) {
				error.value = err;
				playingNow.value = false;
				trackMetadata.value = null;
			}
			return null;
		} finally {
			if (cacheKey.value === requestCacheKey) {
				fetching.value = false;
			}
		}
	};

	watch(() => toValue(username), () => {
		void refresh();
	}, { immediate: true });

	return {
		playingNow,
		trackMetadata,
		fetching,
		error,
		cacheKey,
		refresh,
	};
}

export function useListenBrainzProfile(username: MaybeRefOrGetter<string | null | undefined>) {
	const nowPlaying = useListenBrainzNowPlaying(username);
	const profileTrack = ref<ListenBrainzProfileTrack | null>(null);
	const metadataFetching = ref(false);
	const metadataError = ref<unknown>(null);
	let metadataRequestId = 0;

	watch(nowPlaying.trackMetadata, async (track) => {
		const requestId = ++metadataRequestId;
		metadataError.value = null;

		if (track == null) {
			profileTrack.value = null;
			metadataFetching.value = false;
			return;
		}

		metadataFetching.value = true;
		const title = track.track_name ?? '';
		const artist = track.artist_name ?? '';
		const fallbackUrl = safeHttpUrl(track.additional_info?.origin_url) ?? '#';
		const fallbackProfile: ListenBrainzProfileTrack = {
			title,
			artist,
			img: LISTENBRAINZ_FALLBACK_IMAGE_URL,
			musicbrainzurl: fallbackUrl,
			listenbrainzurl: fallbackUrl,
		};

		try {
			const metadata = await fetchListenBrainzMetadataLookup(title, artist);
			if (requestId !== metadataRequestId) return;
			profileTrack.value = metadata == null ? fallbackProfile : {
				title: metadata.title,
				artist: metadata.artist,
				img: metadata.imageUrl,
				musicbrainzurl: metadata.musicbrainzUrl,
				listenbrainzurl: metadata.listenbrainzUrl,
			};
		} catch (err) {
			if (requestId !== metadataRequestId) return;
			logPlayingNowError(err);
			metadataError.value = err;
			profileTrack.value = null;
		} finally {
			if (requestId === metadataRequestId) {
				metadataFetching.value = false;
			}
		}
	}, { immediate: true });

	return {
		playingNow: nowPlaying.playingNow,
		trackMetadata: nowPlaying.trackMetadata,
		fetching: computed(() => nowPlaying.fetching.value || metadataFetching.value),
		error: computed(() => nowPlaying.error.value ?? metadataError.value),
		cacheKey: nowPlaying.cacheKey,
		refresh: nowPlaying.refresh,
		profile: computed(() => profileTrack.value ?? emptyProfileTrack),
		hasData: computed(() => profileTrack.value != null),
	};
}
