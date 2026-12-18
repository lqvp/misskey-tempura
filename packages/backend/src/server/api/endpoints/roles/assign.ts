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
	kind: 'write:community-role',
	secure: true,

	errors: {
		noSuchRole: {
			message: 'No such role.',
			code: 'NO_SUCH_ROLE',
			id: '6503c040-6af4-4ed9-bf07-f2dd16678eab',
		},
		accessDenied: {
			message: 'Only administrators can edit members of the role.',
			code: 'ACCESS_DENIED',
			id: '25b5bc31-dc79-4ebd-9bd2-c84978fd052c',
		},
		isPrivateRole: {
			message: 'The role is private.',
			code: 'IS_PRIVATE_ROLE',
			id: '7d8724ed-09f5-4082-a4b1-9dfab1bb3edc',
		},
		alreadyAssigned: {
			message: 'The role is already assigned.',
			code: 'ALREADY_ASSIGNED',
			id: 'd31c234f-fb83-47b0-bbcb-919d38bd64ec',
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

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> {
	constructor(
		private communityRoleService: CommunityRoleService,
	) {
		super(meta, paramDef, async (ps, me) => {
			try {
				await this.communityRoleService.join(me, ps.roleId);
			} catch (err) {
				if (err instanceof CommunityRoleError) {
					if (err.reason === 'noSuchRole') throw new ApiError(meta.errors.noSuchRole);
					if (err.reason === 'privateCommunityRole') throw new ApiError(meta.errors.isPrivateRole);
					if (err.reason === 'alreadyAssigned') throw new ApiError(meta.errors.alreadyAssigned);
					if (err.reason === 'notCommunityRole' || err.reason === 'rolePolicyDenied') throw new ApiError(meta.errors.accessDenied);
				}
				throw err;
			}
		});
	}
}
