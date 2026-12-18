/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { CommunityRoleError, CommunityRoleService } from '@/core/CommunityRoleService.js';

export const meta = {
	tags: ['role'],

	requireCredential: true,
	secure: true,

	kind: 'write:community-role',

	errors: {
		noSuchRole: {
			message: 'No such role.',
			code: 'NO_SUCH_ROLE',
			id: '6e519036-a70d-4c76-b679-bc8fb18194e2',
		},
		accessDenied: {
			message: 'Only administrators can edit members of the role.',
			code: 'ACCESS_DENIED',
			id: '24636eee-e8c1-493e-94b2-e16ad401e262',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		roleId: { type: 'string', format: 'misskey:id' },
	},
	required: [
		'roleId',
	],
} as const;

// eslint-disable-next-line import/no-default-export
@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> {
	constructor(
		private communityRoleService: CommunityRoleService,
	) {
		super(meta, paramDef, async (ps, me) => {
			try {
				await this.communityRoleService.leave(me, ps.roleId);
			} catch (err) {
				if (err instanceof CommunityRoleError) {
					if (err.reason === 'noSuchRole') throw new ApiError(meta.errors.noSuchRole);
					if (err.reason === 'notCommunityRole' || err.reason === 'notAssigned') throw new ApiError(meta.errors.accessDenied);
				}
				throw err;
			}
		});
	}
}
