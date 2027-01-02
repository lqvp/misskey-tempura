/*
 * SPDX-FileCopyrightText: chan-mai
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MonoIconService } from '@/core/MonoIconService.js';
import { RoleService } from '@/core/RoleService.js';
import { ApiError } from '../../error.js';

export const meta = {
	tags: ['i'],

	requireCredential: true,

	kind: 'read:account',

	limit: {
		duration: ms('1min'),
		max: 60,
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			colors: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'string',
					optional: false, nullable: false,
				},
			},
			initial: {
				type: 'string',
				optional: false, nullable: false,
			},
		},
	},

	errors: {
		restrictedByRole: {
			message: 'This feature is restricted by your role.',
			code: 'RESTRICTED_BY_ROLE',
			id: '3f0b8b74-1d2c-4f7c-9c1e-8d0e7c5a4b21',
			httpStatusCode: 403,
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private monoIconService: MonoIconService,
		private roleService: RoleService,
	) {
		super(meta, paramDef, async (_ps, me) => {
			const policies = await this.roleService.getUserPolicies(me.id);
			if (!policies.forceMonoIcon) throw new ApiError(meta.errors.restrictedByRole);

			return this.monoIconService.generatePalette();
		});
	}
}
