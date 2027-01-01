/*
 * SPDX-FileCopyrightText: chan-mai
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { Injectable } from '@nestjs/common';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MonoIconService } from '@/core/MonoIconService.js';
import { RoleService } from '@/core/RoleService.js';
import { ApiError } from '../../error.js';

export const meta = {
	tags: ['i'],

	requireCredential: true,

	kind: 'write:account',

	limit: {
		duration: ms('1hour'),
		max: 20,
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		ref: 'MeDetailed',
	},

	errors: {
		restrictedByRole: {
			message: 'This feature is restricted by your role.',
			code: 'RESTRICTED_BY_ROLE',
			id: '8b1f2c39-6d4a-4e2b-9a7c-5f3e1d0b6a72',
			httpStatusCode: 403,
		},

		noFreeSpace: {
			message: 'Cannot apply the mono icon because you have no free space of drive.',
			code: 'NO_FREE_SPACE',
			id: 'b2f6a4d1-8c37-4a5e-b1d9-0e7c3f582a46',
		},

		maxFileSizeExceeded: {
			message: 'Cannot apply the mono icon because it exceeds the maximum file size.',
			code: 'MAX_FILE_SIZE_EXCEEDED',
			id: 'c94e1b7a-3d28-4f60-8a52-6b0d9e4c71f3',
			httpStatusCode: 413,
		},

		unallowedFileType: {
			message: 'Cannot apply the mono icon because it is an unallowed file type.',
			code: 'UNALLOWED_FILE_TYPE',
			id: 'd5a8c260-71f4-4b93-9e6d-2f84a1c70b59',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		color: { type: 'string', pattern: '^#(?:[0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$' },
		onlyIfUnset: { type: 'boolean', default: false },
	},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private monoIconService: MonoIconService,
		private roleService: RoleService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const policies = await this.roleService.getUserPolicies(me.id);
			if (!policies.forceMonoIcon) throw new ApiError(meta.errors.restrictedByRole);

			try {
				return await this.monoIconService.applyAvatar(me, {
					color: ps.color ?? null,
					onlyIfUnset: ps.onlyIfUnset,
				});
			} catch (err) {
				if (err instanceof IdentifiableError) {
					if (err.id === 'c6244ed2-a39a-4e1c-bf93-f0fbd7764fa6') throw new ApiError(meta.errors.noFreeSpace);
					if (err.id === 'f9e4e5f3-4df4-40b5-b400-f236945f7073') throw new ApiError(meta.errors.maxFileSizeExceeded);
					if (err.id === 'bd71c601-f9b0-4808-9137-a330647ced9b') throw new ApiError(meta.errors.unallowedFileType);
				}
				throw err;
			}
		});
	}
}
