/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { HttpRequestService } from '@/core/HttpRequestService.js';
import type { IActor } from './type.js';

export type RemoteMisskeyUserProfile = {
	createdAt: unknown;
	avatarDecorations: unknown;
};

type MisskeyApiResult = {
	reachable: boolean;
	responseOk: boolean;
	json: unknown;
	sizeExceeded: boolean;
};

export function parsePastDate(value: unknown): Date | null {
	if (typeof value !== 'string') return null;
	const date = new Date(value);
	if (Number.isNaN(date.getTime()) || date.getTime() > Date.now() || date.getUTCFullYear() < 1) return null;
	return date;
}

export function isObjectRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function extractMisskeyUserIdFromUri(uri: string): string | null {
	try {
		const match = /^\/users\/([A-Za-z0-9]+)\/?$/.exec(new URL(uri).pathname);
		return match?.[1] ?? null;
	} catch {
		return null;
	}
}

function hasMisskeyApiHints(person: IActor): boolean {
	return '_misskey_summary' in person ||
		'_misskey_requireSigninToViewContents' in person ||
		'_misskey_makeNotesFollowersOnlyBefore' in person ||
		'_misskey_makeNotesHiddenBefore' in person;
}

function isMaxSizeError(err: unknown): boolean {
	return typeof err === 'object' && err !== null && 'type' in err && err.type === 'max-size';
}

async function postMisskeyApi(httpRequestService: HttpRequestService, host: string, endpoint: string, body: Record<string, unknown>, timeout: number, size: number): Promise<MisskeyApiResult> {
	try {
		const res = await httpRequestService.send(`https://${host}/api/${endpoint}`, {
			method: 'POST',
			headers: {
				Accept: 'application/json',
				'Content-Type': 'application/json',
			},
			body: JSON.stringify(body),
			timeout,
			size,
		}, {
			throwErrorWhenResponseNotOk: false,
		});

		if (!res.ok) {
			await res.text().catch(() => '');
			return { reachable: true, responseOk: false, json: null, sizeExceeded: false };
		}

		try {
			return { reachable: true, responseOk: true, json: await res.json(), sizeExceeded: false };
		} catch (err) {
			return { reachable: true, responseOk: true, json: null, sizeExceeded: isMaxSizeError(err) };
		}
	} catch {
		return { reachable: false, responseOk: false, json: null, sizeExceeded: false };
	}
}

function postUsersShow(httpRequestService: HttpRequestService, host: string, body: Record<string, unknown>, timeout: number, size: number): Promise<MisskeyApiResult> {
	return postMisskeyApi(httpRequestService, host, 'users/show', body, timeout, size);
}

export async function fetchRemoteMisskeyUserProfile(httpRequestService: HttpRequestService, host: string, person: IActor): Promise<RemoteMisskeyUserProfile | null> {
	if (!hasMisskeyApiHints(person) || person.id == null) return null;

	const remoteUserId = extractMisskeyUserIdFromUri(person.id);
	if (remoteUserId == null) return null;

	const result = await postUsersShow(httpRequestService, host, { userId: remoteUserId }, 5000, 1024 * 256);
	if (!result.responseOk || !isObjectRecord(result.json)) return null;
	if (result.json.id !== remoteUserId) return null;
	if (result.json.username !== person.preferredUsername) return null;
	if (result.json.host !== null && result.json.host !== undefined) return null;

	return {
		createdAt: result.json.createdAt,
		avatarDecorations: result.json.avatarDecorations,
	};
}

export async function fetchRemoteMisskeyUsers(httpRequestService: HttpRequestService, host: string, remoteUserIds: string[]): Promise<{ reachable: boolean; users: unknown; sizeExceeded: boolean }> {
	const result = await postUsersShow(httpRequestService, host, { userIds: remoteUserIds }, 10000, 1024 * 1024);
	return {
		reachable: result.reachable,
		users: result.responseOk ? result.json : null,
		sizeExceeded: result.sizeExceeded,
	};
}

export async function fetchRemoteMisskeyAvatarDecorations(httpRequestService: HttpRequestService, host: string): Promise<unknown[] | null> {
	const result = await postMisskeyApi(httpRequestService, host, 'get-avatar-decorations', {}, 10000, 1024 * 1024 * 2);
	return result.responseOk && Array.isArray(result.json) ? result.json : null;
}
