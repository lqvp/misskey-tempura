/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import Fastify from 'fastify';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ApiServerService } from './ApiServerService.js';
import { endpointRegistry } from './endpoint-registry.js';
import type { Config } from '@/config.js';

type RecordedRoute = {
	method: string | string[];
	url: string;
};

type TestEndpoint = {
	name: string;
	meta: {
		allowGet?: boolean;
		requireFile?: boolean;
	};
	params: unknown;
	exec: (...args: unknown[]) => unknown;
	validateParams: (...args: unknown[]) => unknown;
};

function createTestContext() {
	const apiCallService = {
		handleRequest: vi.fn(async (ep: TestEndpoint, request: { method: string; query: unknown; body: unknown }, reply: FastifyReply) => {
			reply.code(200).send({
				handler: 'request',
				endpoint: ep.name,
				method: request.method,
				query: request.query,
				body: request.body,
			});
		}),
		handleMultipartRequest: vi.fn(async (ep: TestEndpoint, request: { method: string }, reply: FastifyReply) => {
			reply.code(200).send({
				handler: 'multipart',
				endpoint: ep.name,
				method: request.method,
			});
		}),
	};

	const moduleRef = {
		create: vi.fn(async () => ({
			exec: vi.fn(async () => ({})),
		})),
	};

	const instancesRepository = {
		find: vi.fn(async () => [{ host: 'example.com' }, { host: 'example.net' }]),
	};

	const accessTokensRepository = {
		findOneBy: vi.fn(async () => null),
		update: vi.fn(),
	};

	const userEntityService = {
		pack: vi.fn(async () => ({ id: 'user' })),
	};

	const signupApiService = {
		signup: vi.fn((_request: unknown, reply: FastifyReply) => {
			reply.code(201).send({ route: 'signup' });
		}),
		signupPending: vi.fn((_request: unknown, reply: FastifyReply) => {
			reply.code(201).send({ route: 'signup-pending' });
		}),
	};

	const signinApiService = {
		signin: vi.fn((_request: unknown, reply: FastifyReply) => {
			reply.code(200).send({ route: 'signin-flow' });
		}),
	};

	const signinWithPasskeyApiService = {
		signin: vi.fn((_request: unknown, reply: FastifyReply) => {
			reply.code(200).send({ route: 'signin-with-passkey' });
		}),
	};

	const service = new ApiServerService(
		moduleRef as any,
		{ maxFileSize: 8 * 1024 * 1024 } as Config,
		instancesRepository as any,
		accessTokensRepository as any,
		userEntityService as any,
		apiCallService as any,
		signupApiService as any,
		signinApiService as any,
		signinWithPasskeyApiService as any,
	);

	return {
		service,
		moduleRef,
		apiCallService,
		instancesRepository,
		accessTokensRepository,
		userEntityService,
		signupApiService,
		signinApiService,
		signinWithPasskeyApiService,
	};
}

describe('ApiServerService wildcard routing', () => {
	let app: FastifyInstance;
	let routes: RecordedRoute[];
	let ctx: ReturnType<typeof createTestContext>;

	beforeEach(async () => {
		routes = [];
		ctx = createTestContext();
		app = Fastify();
		app.addHook('onRoute', (route) => {
			routes.push({ method: route.method, url: route.url });
		});
		// Mirror ClientServerService's catch-all so tests detect accidental fall-through
		// to the HTML client app (which would respond 200 instead of the API 404).
		app.get('*', async (_request, reply) => {
			reply.code(200);
			return 'CLIENT_HTML';
		});
		await app.register(ctx.service.createServer, { prefix: '/api' });
		await app.ready();
	});

	afterEach(async () => {
		await app.close();
	});

	test('registers one wildcard route instead of one route per endpoint', () => {
		const wildcard = routes.filter((route) => route.url === '/api/*');
		expect(wildcard).toHaveLength(2);
		expect(wildcard.some((route) => Array.isArray(route.method) && route.method.includes('GET') && route.method.includes('POST'))).toBe(true);
		expect(wildcardHead(wildcard)).toBe(true);

		const staticRouteUrls = new Set([
			'/api/signup',
			'/api/signin-flow',
			'/api/signin-with-passkey',
			'/api/signup-pending',
			'/api/v1/instance/peers',
			'/api/miauth/:session/check',
			'/api/clear-browser-cache',
		]);
		for (const route of routes) {
			if (!route.url.startsWith('/api')) continue;
			if (route.url === '/api/*') continue;
			// @fastify/cors registers its own preflight OPTIONS route.
			if (route.method === 'OPTIONS' && route.url === '/api*') continue;
			expect(staticRouteUrls.has(route.url), JSON.stringify(route)).toBe(true);
		}

		const registeredUrls = new Set(routes.map((route) => route.url));
		expect(registeredUrls.has('/api/notes/create')).toBe(false);
		expect(registeredUrls.has('/api/users')).toBe(false);
		expect(registeredUrls.has('/api/drive/files/create')).toBe(false);
		expect(endpointRegistry.length).toBeGreaterThan(0);
		// ハンドラは初回実行時に遅延生成されるため、ルート登録時点では生成しない
		expect(ctx.moduleRef.create).not.toHaveBeenCalled();
	});

	test('dispatches allowed GET endpoints to handleRequest', async () => {
		const res = await app.inject({ method: 'GET', url: '/api/users?limit=5' });

		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({
			handler: 'request',
			endpoint: 'users',
			method: 'GET',
			query: { limit: '5' },
		});
		expect(res.headers['cache-control']).toBe('private, max-age=0, must-revalidate');
		expect(ctx.apiCallService.handleRequest).toHaveBeenCalledTimes(1);
		expect(ctx.apiCallService.handleMultipartRequest).not.toHaveBeenCalled();

		const ep = ctx.apiCallService.handleRequest.mock.calls[0][0];
		expect(ep.name).toBe('users');
		expect(ep.meta.allowGet).toBe(true);
		expect(ep.params).toBeDefined();
		expect(typeof ep.exec).toBe('function');
		expect(typeof ep.validateParams).toBe('function');
	});

	test('dispatches POST endpoints to handleRequest', async () => {
		const res = await app.inject({
			method: 'POST',
			url: '/api/notes/create',
			payload: { text: 'hello' },
		});

		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({
			handler: 'request',
			endpoint: 'notes/create',
			method: 'POST',
			query: {},
			body: { text: 'hello' },
		});
		expect(res.headers['cache-control']).toBe('private, max-age=0, must-revalidate');
		expect(ctx.apiCallService.handleRequest).toHaveBeenCalledTimes(1);
		expect(ctx.apiCallService.handleMultipartRequest).not.toHaveBeenCalled();
	});

	test('returns 405 for GET requests to endpoints that disallow GET', async () => {
		const res = await app.inject({ method: 'GET', url: '/api/notes/create' });

		expect(res.statusCode).toBe(405);
		expect(ctx.apiCallService.handleRequest).not.toHaveBeenCalled();
		expect(ctx.apiCallService.handleMultipartRequest).not.toHaveBeenCalled();

		const fileRes = await app.inject({ method: 'GET', url: '/api/drive/files/create' });
		expect(fileRes.statusCode).toBe(405);
		expect(ctx.apiCallService.handleRequest).not.toHaveBeenCalled();
		expect(ctx.apiCallService.handleMultipartRequest).not.toHaveBeenCalled();
	});

	test('dispatches requireFile endpoints to handleMultipartRequest', async () => {
		const res = await app.inject({
			method: 'POST',
			url: '/api/drive/files/create',
			payload: { i: 'token' },
		});

		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({
			handler: 'multipart',
			endpoint: 'drive/files/create',
			method: 'POST',
		});
		expect(ctx.apiCallService.handleMultipartRequest).toHaveBeenCalledTimes(1);
		expect(ctx.apiCallService.handleMultipartRequest.mock.calls[0][0].meta.requireFile).toBe(true);
		expect(ctx.apiCallService.handleRequest).not.toHaveBeenCalled();
	});

	test('returns 404 UNKNOWN_API_ENDPOINT for unknown paths', async () => {
		for (const method of ['GET', 'POST'] as const) {
			const res = await app.inject({ method, url: '/api/does/not/exist' });
			expect(res.statusCode).toBe(404);
			expect(res.json()).toEqual({
				error: {
					message: 'Unknown API endpoint.',
					code: 'UNKNOWN_API_ENDPOINT',
					id: '2ca3b769-540a-4f08-9dd5-b5a825b6d0f1',
					kind: 'client',
				},
			});
			expect(res.headers['cache-control']).toBe('private, max-age=0, must-revalidate');
			expect(res.body).not.toBe('CLIENT_HTML');
		}

		const trailingSlashRes = await app.inject({ method: 'GET', url: '/api/notes/create/' });
		expect(trailingSlashRes.statusCode).toBe(404);
		expect(ctx.apiCallService.handleRequest).not.toHaveBeenCalled();
		expect(ctx.apiCallService.handleMultipartRequest).not.toHaveBeenCalled();

		// A percent-encoded slash must not be decoded into an endpoint separator.
		for (const method of ['GET', 'POST'] as const) {
			const encodedSlashRes = await app.inject({ method, url: '/api/notes%2Fcreate' });
			expect(encodedSlashRes.statusCode).toBe(404);
			expect(ctx.apiCallService.handleRequest).not.toHaveBeenCalled();
			expect(ctx.apiCallService.handleMultipartRequest).not.toHaveBeenCalled();

			// Static routes must also not accept a percent-encoded trailing slash.
			const staticEncodedSlashRes = await app.inject({ method, url: '/api/signup%2F' });
			expect(staticEncodedSlashRes.statusCode).toBe(404);
			expect(ctx.apiCallService.handleRequest).not.toHaveBeenCalled();
			expect(ctx.apiCallService.handleMultipartRequest).not.toHaveBeenCalled();
		}
	});

	test('keeps static routes working and prioritized over the wildcard', async () => {
		const peersRes = await app.inject({ method: 'GET', url: '/api/v1/instance/peers' });
		expect(peersRes.statusCode).toBe(200);
		expect(peersRes.json()).toEqual(['example.com', 'example.net']);
		expect(ctx.instancesRepository.find).toHaveBeenCalledWith({
			select: { host: true },
			where: { suspensionState: 'none' },
		});
		expect(peersRes.headers['cache-control']).toBe('private, max-age=0, must-revalidate');

		// Parametric route must win over the POST wildcard.
		const miauthRes = await app.inject({ method: 'POST', url: '/api/miauth/abc123/check' });
		expect(miauthRes.statusCode).toBe(200);
		expect(miauthRes.json()).toEqual({ ok: false });
		expect(ctx.accessTokensRepository.findOneBy).toHaveBeenCalledWith({ session: 'abc123' });

		const signupRes = await app.inject({ method: 'POST', url: '/api/signup', payload: {} });
		expect(signupRes.statusCode).toBe(201);
		expect(signupRes.json()).toEqual({ route: 'signup' });

		const signinFlowRes = await app.inject({ method: 'POST', url: '/api/signin-flow', payload: {} });
		expect(signinFlowRes.statusCode).toBe(200);
		expect(signinFlowRes.json()).toEqual({ route: 'signin-flow' });

		const passkeyRes = await app.inject({ method: 'POST', url: '/api/signin-with-passkey', payload: {} });
		expect(passkeyRes.statusCode).toBe(200);
		expect(passkeyRes.json()).toEqual({ route: 'signin-with-passkey' });

		const pendingRes = await app.inject({ method: 'POST', url: '/api/signup-pending', payload: { code: '123456' } });
		expect(pendingRes.statusCode).toBe(201);
		expect(pendingRes.json()).toEqual({ route: 'signup-pending' });

		for (const method of ['GET', 'POST'] as const) {
			const clearRes = await app.inject({ method, url: '/api/clear-browser-cache' });
			expect(clearRes.statusCode).toBe(204);
			expect(clearRes.headers['clear-site-data']).toContain('"cache"');
		}

		expect(ctx.apiCallService.handleRequest).not.toHaveBeenCalled();
		expect(ctx.apiCallService.handleMultipartRequest).not.toHaveBeenCalled();
	});

	test('does not expose HEAD for non-GET API endpoints while allowing allowGet HEAD and static GET HEAD', async () => {
		for (const url of ['/api/notes/create', '/api/does/not/exist']) {
			const res = await app.inject({ method: 'HEAD', url });
			expect(res.statusCode).toBe(404);
			expect(res.body).toBe('');
		}
		expect(ctx.apiCallService.handleRequest).not.toHaveBeenCalled();
		expect(ctx.apiCallService.handleMultipartRequest).not.toHaveBeenCalled();

		const usersRes = await app.inject({ method: 'HEAD', url: '/api/users' });
		expect(usersRes.statusCode).toBe(200);
		expect(usersRes.body).toBe('');
		expect(ctx.apiCallService.handleRequest).toHaveBeenCalledTimes(1);

		const peersRes = await app.inject({ method: 'HEAD', url: '/api/v1/instance/peers' });
		expect(peersRes.statusCode).toBe(200);
		expect(ctx.instancesRepository.find).toHaveBeenCalledTimes(1);
	});

	test('enforces the 1 MiB body limit on non-file endpoints', async () => {
		const res = await app.inject({
			method: 'POST',
			url: '/api/notes/create',
			headers: { 'content-type': 'application/json' },
			payload: JSON.stringify({ text: 'x'.repeat(1024 * 1024) }),
		});

		expect(res.statusCode).toBe(413);
		expect(ctx.apiCallService.handleRequest).not.toHaveBeenCalled();
	});
});

function wildcardHead(routes: RecordedRoute[]): boolean {
	return routes.some((route) => route.method === 'HEAD');
}
