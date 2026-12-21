/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { ModuleRef } from '@nestjs/core';
import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import type { Config } from '@/config.js';
import type { InstancesRepository, AccessTokensRepository } from '@/models/_.js';
import { DI } from '@/di-symbols.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { bindThis } from '@/decorators.js';
import endpoints from './endpoints.js';
import type { IEndpoint } from './endpoints.js';
import { ApiCallService } from './ApiCallService.js';
import { SignupApiService } from './SignupApiService.js';
import { SigninApiService } from './SigninApiService.js';
import { SigninWithPasskeyApiService } from './SigninWithPasskeyApiService.js';
import type { FastifyInstance, FastifyPluginOptions } from 'fastify';

const MULTIPART_MAX_FIELDS = 16;
const MULTIPART_MAX_FIELD_SIZE = 16 * 1024;

type RegisteredEndpoint = IEndpoint & {
	exec: any;
	validateParams: (params: any) => void;
};

const unknownEndpointResponse = {
	error: {
		message: 'Unknown API endpoint.',
		code: 'UNKNOWN_API_ENDPOINT',
		id: '2ca3b769-540a-4f08-9dd5-b5a825b6d0f1',
		kind: 'client',
	},
};

@Injectable()
export class ApiServerService {
	constructor(
		private moduleRef: ModuleRef,

		@Inject(DI.config)
		private config: Config,

		@Inject(DI.instancesRepository)
		private instancesRepository: InstancesRepository,

		@Inject(DI.accessTokensRepository)
		private accessTokensRepository: AccessTokensRepository,

		private userEntityService: UserEntityService,
		private apiCallService: ApiCallService,
		private signupApiService: SignupApiService,
		private signinApiService: SigninApiService,
		private signinWithPasskeyApiService: SigninWithPasskeyApiService,
	) {
		//this.createServer = this.createServer.bind(this);
	}

	@bindThis
	public createServer(fastify: FastifyInstance, options: FastifyPluginOptions, done: (err?: Error) => void) {
		fastify.register(cors, {
			origin: '*',
		});

		fastify.register(multipart, {
			limits: {
				fileSize: this.config.maxFileSize,
				files: 1,
				fields: MULTIPART_MAX_FIELDS,
				fieldSize: MULTIPART_MAX_FIELD_SIZE,
				parts: MULTIPART_MAX_FIELDS + 1,
			},
		});

		// Prevent cache
		fastify.addHook('onRequest', (request, reply, done) => {
			reply.header('Cache-Control', 'private, max-age=0, must-revalidate');
			done();
		});

		// Resolve all endpoints up front, then dispatch them from a single wildcard route.
		// Registering one route per endpoint made Fastify's router hold hundreds of
		// entries (several MiB of startup memory) for the same dispatch logic.
		const endpointMap = new Map<string, RegisteredEndpoint>();
		for (const endpoint of endpoints) {
			const endpointInstance = this.moduleRef.get('ep:' + endpoint.name, { strict: false });
			endpointMap.set(endpoint.name, {
				name: endpoint.name,
				meta: endpoint.meta,
				params: endpoint.params,
				exec: endpointInstance.exec,
				validateParams: endpointInstance.validateParams,
			});
		}

		fastify.route<{
			Params: { '*': string; },
			Body: Record<string, unknown>,
			Querystring: Record<string, unknown>,
		}>({
			method: ['GET', 'POST'],
			exposeHeadRoute: false,
			url: '/*',
			bodyLimit: 1024 * 1024,
			handler: async (request, reply) => {
				// Fastify decodes wildcard params, so `%2F` would otherwise be treated as
				// a path separator. Keep the previous single-segment matching behavior.
				const rawPath = request.raw.url?.split('?', 1)[0] ?? '';
				if (/%2f/i.test(rawPath)) {
					reply.code(404);
					reply.send(unknownEndpointResponse);
					return reply;
				}

				const ep = endpointMap.get(request.params['*']);

				if (ep == null) {
					reply.code(404);
					// Mock ApiCallService.send's error handling
					reply.send(unknownEndpointResponse);
					return reply;
				}

				if (request.method === 'GET' && !ep.meta.allowGet) {
					reply.code(405);
					reply.send();
					return reply;
				}

				// Await so that any error can automatically be translated to HTTP 500
				if (ep.meta.requireFile) {
					await this.apiCallService.handleMultipartRequest(ep, request, reply);
				} else {
					await this.apiCallService.handleRequest(ep, request, reply);
				}
				return reply;
			},
		});

		// The wildcard GET/POST route disables automatic HEAD exposure (as the
		// per-endpoint routes did). Keep returning 404 for HEAD under /api so it does
		// not fall through to the client catch-all route and serve the HTML app.
		fastify.route({
			method: 'HEAD',
			url: '/*',
			handler: (request, reply) => {
				reply.code(404);
				reply.send();
			},
		});

		fastify.post<{
			Body: {
				username: string;
				password: string;
				host?: string;
				invitationCode?: string;
				emailAddress?: string;
				reason?: string;
				'hcaptcha-response'?: string;
				'g-recaptcha-response'?: string;
				'turnstile-response'?: string;
				'm-captcha-response'?: string;
				'cap-response'?: string;
				'testcaptcha-response'?: string;
			}
		}>('/signup', (request, reply) => this.signupApiService.signup(request, reply));

		fastify.post<{
			Body: {
				username: string;
				password?: string;
				token?: string;
				credential?: AuthenticationResponseJSON;
				'hcaptcha-response'?: string;
				'g-recaptcha-response'?: string;
				'turnstile-response'?: string;
				'm-captcha-response'?: string;
				'cap-response'?: string;
				'testcaptcha-response'?: string;
			};
		}>('/signin-flow', (request, reply) => this.signinApiService.signin(request, reply));

		fastify.post<{
			Body: {
				credential?: AuthenticationResponseJSON;
				context?: string;
			};
		}>('/signin-with-passkey', (request, reply) => this.signinWithPasskeyApiService.signin(request, reply));

		fastify.post<{ Body: { code: string; } }>('/signup-pending', (request, reply) => this.signupApiService.signupPending(request, reply));

		fastify.get('/v1/instance/peers', async (request, reply) => {
			const instances = await this.instancesRepository.find({
				select: { host: true },
				where: {
					suspensionState: 'none',
				},
			});

			return instances.map(instance => instance.host);
		});

		fastify.post<{ Params: { session: string; } }>('/miauth/:session/check', async (request, reply) => {
			const token = await this.accessTokensRepository.findOneBy({
				session: request.params.session,
			});

			if (token && token.session != null && !token.fetched) {
				this.accessTokensRepository.update(token.id, {
					fetched: true,
				});

				return {
					ok: true,
					token: token.token,
					user: await this.userEntityService.pack(token.userId, null, { schema: 'UserDetailedNotMe' }),
				};
			} else {
				return {
					ok: false,
				};
			}
		});

		fastify.route({
			method: ['GET', 'POST'],
			exposeHeadRoute: false,
			url: '/clear-browser-cache',
			handler: (request, reply) => {
				reply.header('Clear-Site-Data', '"cache", "prefetchCache", "prerenderCache", "executionContexts"');
				reply.code(204);
				reply.send();
			},
		});

		done();
	}
}
