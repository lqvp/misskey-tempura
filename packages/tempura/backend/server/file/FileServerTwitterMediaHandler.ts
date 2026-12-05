/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { StatusError } from '@/misc/status-error.js';
import { loadGot } from '@tempura/backend/misc/heavy-dependencies.js';
import type { HttpRequestService } from '@/core/HttpRequestService.js';
import type { FastifyReply, FastifyRequest } from 'fastify';

type TwitterMediaQuery = {
	url?: string;
};

const ALLOWED_HOSTS = new Set([
	'video.twimg.com',
]);

const PASSTHROUGH_HEADERS = [
	'accept-ranges',
	'cache-control',
	'content-encoding',
	'content-length',
	'content-range',
	'content-type',
	'etag',
	'last-modified',
] as const;

export class FileServerTwitterMediaHandler {
	constructor(
		private httpRequestService: HttpRequestService,
	) {}

	public async handle(request: FastifyRequest<{ Querystring: TwitterMediaQuery }>, reply: FastifyReply) {
		if (!request.headers['user-agent']) {
			throw new StatusError('User-Agent is required', 400, 'User-Agent is required');
		}

		const url = request.query.url;
		if (typeof url !== 'string') {
			throw new StatusError('URL is required', 400, 'URL is required');
		}

		const urlObj = this.validateUrl(url);
		const { default: got, HTTPError } = await loadGot();

		const headers: Record<string, string> = {
			'User-Agent': request.headers['user-agent'],
			'Accept': request.headers.accept ?? '*/*',
		};

		if (typeof request.headers.range === 'string') {
			headers.Range = request.headers.range;
		}

		try {
			return await new Promise((resolve, reject) => {
				const upstream = got.stream(urlObj, {
					headers,
					timeout: {
						lookup: 10 * 1000,
						connect: 10 * 1000,
						secureConnect: 10 * 1000,
						socket: 30 * 1000,
						response: 10 * 1000,
						send: 10 * 1000,
					},
					agent: {
						http: this.httpRequestService.getAgentForHttp(urlObj),
						https: this.httpRequestService.getAgentForHttps(urlObj),
					},
					followRedirect: false,
					decompress: false,
					http2: false,
					retry: {
						limit: 0,
					},
					throwHttpErrors: false,
					enableUnixSockets: false,
				});

				upstream.once('response', (res) => {
					for (const name of PASSTHROUGH_HEADERS) {
						const value = res.headers[name];
						if (typeof value === 'string') reply.header(name, value);
					}

					const status = res.statusCode ?? 502;
					if (!reply.hasHeader('cache-control')) {
						reply.header('Cache-Control', status === 200 || status === 206 ? 'public, max-age=86400' : 'no-store');
					}
					reply.header('Content-Security-Policy', 'default-src \'none\'; media-src \'self\'');
					reply.header('X-Content-Type-Options', 'nosniff');
					reply.code(status);
					resolve(reply.send(upstream));
				});

				upstream.once('error', (err) => {
					upstream.destroy();
					reject(err);
				});
			});
		} catch (e) {
			if (e instanceof HTTPError) {
				throw new StatusError(`${e.response.statusCode} ${e.response.statusMessage}`, e.response.statusCode, e.response.statusMessage);
			}
			throw e;
		}
	}

	private validateUrl(rawUrl: string): URL {
		let url: URL;
		try {
			url = new URL(rawUrl);
		} catch {
			throw new StatusError('Invalid URL', 400, 'Invalid URL');
		}

		if (url.protocol !== 'https:' || !ALLOWED_HOSTS.has(url.hostname) || url.username !== '' || url.password !== '') {
			throw new StatusError('Only Twitter video CDN URLs are allowed', 403, 'Rejected host');
		}

		return url;
	}
}
