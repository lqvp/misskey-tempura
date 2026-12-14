/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { ref } from 'vue';
import { apiUrl } from '@@/js/config.js';
import { $i } from '@/i.js';
import { globalEvents } from '@/events.js';
export const pendingApiRequestsCount = ref(0);

/**
 * Misskey API の業務エラーを Error として保持する。
 *
 * API 応答の plain object をそのまま throw すると、Sentry/Rustrak では
 * "Object captured as exception" 扱いになり code ごとの分類や検索ができない。
 * code/name/message/info は従来の object と同じプロパティとして参照できるようにする。
 */
export class MisskeyApiError extends Error {
	public readonly id?: string;
	public readonly code?: string;
	public readonly kind?: Misskey.api.APIError['kind'];
	public readonly info?: Misskey.api.APIError['info'];
	public readonly endpoint: string;
	public readonly statusCode?: number;

	constructor(error: Partial<Misskey.api.APIError> & { statusCode?: number }, endpoint: string) {
		super(error.message ?? error.code ?? 'Misskey API error');
		this.name = error.code || 'MisskeyApiError';
		this.id = error.id;
		this.code = error.code;
		this.kind = error.kind;
		this.info = error.info;
		this.endpoint = endpoint;
		this.statusCode = error.statusCode;
	}
}

function toApiError(body: unknown, endpoint: string): Error {
	const error = body != null && typeof body === 'object'
		? (body as { error?: Partial<Misskey.api.APIError> }).error
		: undefined;
	if (error != null && typeof error === 'object' && (
		typeof error.message === 'string' ||
		typeof error.code === 'string' ||
		typeof error.id === 'string'
	)) {
		return new MisskeyApiError(error, endpoint);
	}

	// signup / signin などの生 Fastify ルートは endpoint 形式ではなく
	// { statusCode, error, message } を返す。message は SIGNUP_RESTRICTED_BY_NETWORK のような
	// 機械可読コードとして使われることがあるので、大文字コードらしい場合は code にも保持する。
	const rawError = body != null && typeof body === 'object'
		? body as { statusCode?: unknown; message?: unknown }
		: undefined;
	if (typeof rawError?.statusCode === 'number' && typeof rawError.message === 'string') {
		const code = /^[A-Z][A-Z0-9_]*$/.test(rawError.message) ? rawError.message : undefined;
		return new MisskeyApiError({
			statusCode: rawError.statusCode,
			code,
			message: rawError.message,
		}, endpoint);
	}
	return new Error(`Misskey API error: ${endpoint}`);
}

// Implements Misskey.api.ApiClient.request
export function misskeyApi<
	E extends keyof Misskey.Endpoints,
	P extends Misskey.Endpoints[E]['req'] = Misskey.Endpoints[E]['req'],
	R = Misskey.api.SwitchCaseResponseType<E, P>,
>(
	endpoint: E,
	data: P = {} as any,
	token?: string | null | undefined,
	signal?: AbortSignal,
): Promise<R> {
	if (endpoint.includes('://')) throw new Error('invalid endpoint');
	pendingApiRequestsCount.value++;

	const payload = data as P & { i?: string | null };

	const onFinally = () => {
		pendingApiRequestsCount.value--;
	};

	const promise = new Promise<R>((resolve, reject) => {
		// Append a credential
		if ($i) payload.i = $i.token;
		if (token !== undefined) payload.i = token;

		// Send request
		window.fetch(`${apiUrl}/${endpoint}`, {
			method: 'POST',
			body: JSON.stringify(payload),
			credentials: 'omit',
			cache: 'no-cache',
			headers: {
				'Content-Type': 'application/json',
			},
			signal,
		}).then(async (res) => {
			const body = res.status === 204 ? null : await res.json();
			if ((res.status === 200 || res.status === 204) && $i && payload.i === $i.token && (
				endpoint === 'mute/create' || endpoint === 'mute/delete' ||
				endpoint === 'blocking/create' || endpoint === 'blocking/delete'
			)) {
				globalEvents.emit('userRelationsChanged');
			}

			if (res.status === 200) {
				resolve(body as R);
			} else if (res.status === 204) {
				resolve(undefined as R); // void -> undefined
			} else {
				reject(toApiError(body, endpoint));
			}
		}).catch(reject);
	});

	promise.then(onFinally, onFinally);

	return promise;
}

// Implements Misskey.api.ApiClient.request

export function misskeyApiGet<
	E extends keyof Misskey.Endpoints,
	P extends Misskey.Endpoints[E]['req'] = Misskey.Endpoints[E]['req'],
	R = Misskey.api.SwitchCaseResponseType<E, P>,
>(
	endpoint: E,
	data: P = {} as any,
	token?: string | null | undefined,
): Promise<R> {
	pendingApiRequestsCount.value++;

	const onFinally = () => {
		pendingApiRequestsCount.value--;
	};

	const params = { ...data as any } as P & { i?: string | null };
	if ($i) params.i = $i.token;
	if (token !== undefined) params.i = token;

	const query = new URLSearchParams(Object.entries(params).reduce((acc, [k, v]) => {
		if (v == null) return acc;
		acc[k] = String(v);
		return acc;
	}, {} as Record<string, string>));

	const promise = new Promise<R>((resolve, reject) => {
		// Send request
		window.fetch(`${apiUrl}/${endpoint}?${query}`, {
			method: 'GET',
			credentials: 'omit',
			cache: 'default',
			headers: {
				'Content-Type': 'application/json',
			},
		}).then(async (res) => {
			const body = res.status === 204 ? null : await res.json();

			if (res.status === 200) {
				resolve(body as R);
			} else if (res.status === 204) {
				resolve(undefined as R); // void -> undefined
			} else {
				reject(toApiError(body, endpoint));
			}
		}).catch(reject);
	});

	promise.then(onFinally, onFinally);

	return promise;
}
