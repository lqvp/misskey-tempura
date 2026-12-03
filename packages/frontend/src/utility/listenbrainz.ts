/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { safeHttpUrl } from '@@/js/url.js';

const LISTENBRAINZ_API_BASE_URL = 'https://api.listenbrainz.org/1';

export const LISTENBRAINZ_FALLBACK_IMAGE_URL = 'https://coverartarchive.org/img/big_logo.svg';

export type ListenBrainzTrackAdditionalInfo = {
	duration?: number;
	duration_ms?: number;
	media_player?: string;
	music_service_name?: string;
	music_service?: string;
	origin_url?: string;
	submission_client?: string;
	submission_client_version?: string;
	recording_mbid?: string;
	release_mbid?: string;
	tracknumber?: string;
	isrc?: string;
	spotify_id?: string;
	tags?: string[];
} & Record<string, unknown>;

export type ListenBrainzTrackMetadata = {
	artist_name?: string;
	track_name?: string;
	release_name?: string;
	additional_info?: ListenBrainzTrackAdditionalInfo;
} & Record<string, unknown>;

export type ListenBrainzPlayingNow = {
	playingNow: boolean;
	trackMetadata: ListenBrainzTrackMetadata;
};

export type ListenBrainzMetadataLookupResult = {
	title: string;
	artist: string;
	imageUrl: string;
	musicbrainzUrl: string;
	listenbrainzUrl: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

export function listenBrainzPlayingNowCacheKey(username: string): string {
	return `playing-now:${username}`;
}

export function listenBrainzPlayingNowUrl(username: string): string {
	return `${LISTENBRAINZ_API_BASE_URL}/user/${encodeURIComponent(username)}/playing-now`;
}

export function normalizeListenBrainzPlayingNowResponse(data: unknown): ListenBrainzPlayingNow | null {
	if (!isRecord(data) || !isRecord(data.payload) || !Array.isArray(data.payload.listens)) return null;

	const listen: unknown = data.payload.listens[0];
	if (!isRecord(listen) || !isRecord(listen.track_metadata)) return null;

	return {
		playingNow: listen.playing_now === true,
		trackMetadata: listen.track_metadata as ListenBrainzTrackMetadata,
	};
}

export async function fetchListenBrainzPlayingNow(username: string): Promise<ListenBrainzPlayingNow | null> {
	const response = await window.fetch(listenBrainzPlayingNowUrl(username), {
		method: 'GET',
		headers: {
			'Content-Type': 'application/json',
		},
	});
	if (!response.ok) throw new Error(`ListenBrainz returned ${response.status}`);

	return normalizeListenBrainzPlayingNowResponse(await response.json());
}

const pendingPlayingNowRequests = new Map<string, Promise<ListenBrainzPlayingNow | null>>();

/**
 * Shares only in-flight requests. Completed now-playing responses are not cached
 * because the track can change at any time.
 */
export function fetchSharedListenBrainzPlayingNow(username: string): Promise<ListenBrainzPlayingNow | null> {
	const cacheKey = listenBrainzPlayingNowCacheKey(username);
	const pending = pendingPlayingNowRequests.get(cacheKey);
	if (pending != null) return pending;

	const request = fetchListenBrainzPlayingNow(username);
	pendingPlayingNowRequests.set(cacheKey, request);
	request.then(() => {
		if (pendingPlayingNowRequests.get(cacheKey) === request) {
			pendingPlayingNowRequests.delete(cacheKey);
		}
	}, () => {
		if (pendingPlayingNowRequests.get(cacheKey) === request) {
			pendingPlayingNowRequests.delete(cacheKey);
		}
	});
	return request;
}

export function normalizeListenBrainzMetadataLookupResponse(data: unknown): ListenBrainzMetadataLookupResult | null {
	if (!isRecord(data) || typeof data.recording_name !== 'string' || data.recording_name === '') return null;

	const additionalInfo = isRecord(data.additional_info) ? data.additional_info : null;
	const originUrl = typeof additionalInfo?.origin_url === 'string' ? additionalInfo.origin_url : null;
	const fallbackUrl = safeHttpUrl(originUrl) ?? '#';
	const recordingMbid = typeof data.recording_mbid === 'string' && data.recording_mbid !== '' ? data.recording_mbid : null;
	const releaseMbid = typeof data.release_mbid === 'string' && data.release_mbid !== '' ? data.release_mbid : null;

	return {
		title: data.recording_name,
		artist: typeof data.artist_credit_name === 'string' ? data.artist_credit_name : '',
		imageUrl: releaseMbid
			? `https://coverartarchive.org/release/${releaseMbid}/front-250`
			: LISTENBRAINZ_FALLBACK_IMAGE_URL,
		musicbrainzUrl: recordingMbid
			? `https://musicbrainz.org/recording/${recordingMbid}`
			: fallbackUrl,
		listenbrainzUrl: recordingMbid
			? `https://listenbrainz.org/player?recording_mbids=${recordingMbid}`
			: fallbackUrl,
	};
}

export async function fetchListenBrainzMetadataLookup(title: string, artist: string): Promise<ListenBrainzMetadataLookupResult | null> {
	const lookupUrl = new URL(`${LISTENBRAINZ_API_BASE_URL}/metadata/lookup/`);
	lookupUrl.searchParams.set('artist_name', artist);
	lookupUrl.searchParams.set('recording_name', title);

	const response = await window.fetch(lookupUrl.toString(), {
		method: 'GET',
		headers: {
			'Content-Type': 'application/json',
		},
	});
	return normalizeListenBrainzMetadataLookupResponse(await response.json());
}
