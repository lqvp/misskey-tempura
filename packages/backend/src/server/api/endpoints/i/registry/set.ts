/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { RegistryApiService, RegistryConflictError } from '@/core/RegistryApiService.js';
import { ApiError } from '../../../error.js';

export const meta = {
	requireCredential: true,
	kind: 'write:account',

	errors: {
		registryConflict: {
			message: 'Registry item conflict.',
			code: 'REGISTRY_CONFLICT',
			id: 'e7d2c233-0fbd-4f6a-aa08-65736ccc1b2c',
		},
	},

	res: {
		type: 'object',
		properties: {
			revision: {
				type: 'integer',
				optional: false,
			},
			updatedAt: {
				type: 'string',
				optional: false,
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		key: { type: 'string', minLength: 1 },
		value: {},
		scope: { type: 'array', default: [], items: {
			type: 'string', pattern: /^[a-zA-Z0-9_]+$/.toString().slice(1, -1),
		} },
		domain: { type: 'string', nullable: true },
		expectedRevision: { type: 'integer', nullable: true, minimum: 0 },
	},
	required: ['key', 'value', 'scope'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private registryApiService: RegistryApiService,
	) {
		super(meta, paramDef, async (ps, me, accessToken) => {
			try {
				const result = await this.registryApiService.set(me.id, accessToken ? accessToken.id : (ps.domain ?? null), ps.scope, ps.key, ps.value, ps.expectedRevision);

				return {
					revision: result.revision,
					updatedAt: result.updatedAt.toISOString(),
				};
			} catch (err) {
				if (err instanceof RegistryConflictError) {
					throw new ApiError(meta.errors.registryConflict, {
						current: err.current == null ? null : {
							revision: err.current.revision,
							updatedAt: err.current.updatedAt.toISOString(),
							value: err.current.value,
						},
					});
				}
				throw err;
			}
		});
	}
}
