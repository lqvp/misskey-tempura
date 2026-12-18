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
			id: 'cd23ef55-09ad-428a-ac61-95a45e124b32',
		},
		accessDenied: {
			message: 'Only administrators can edit of the role.',
			code: 'ACCESS_DENIED',
			id: '4266f6c5-8745-44e9-8fb8-7d464085c724',
		},
		notOwnerOrpermissionDenied: {
			message: 'You are not this role owner.',
			code: 'NOT_OWNER_OR_PERMISSION_DENIED',
			id: '73952b00-d3e3-4038-b2c6-f4b4532e3906',
		},
		emptyName: {
			message: 'Name is empty.',
			code: 'EMPTY_NAME',
			id: 'e787f7ba-a46c-46ef-a6dc-44b98e499e62',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		roleId: { type: 'string', format: 'misskey:id' },
		name: { type: 'string' },
		description: { type: 'string' },
		color: { type: 'string', nullable: true },
		iconUrl: { type: 'string', nullable: true },
		isPublic: { type: 'boolean' },
	},
	required: [
		'roleId',
		'name',
		'description',
		'color',
		'iconUrl',
		'isPublic',
	],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> {
	constructor(
		private communityRoleService: CommunityRoleService,
	) {
		super(meta, paramDef, async (ps, me) => {
			try {
				await this.communityRoleService.update(me, ps.roleId, ps);
			} catch (err) {
				if (err instanceof CommunityRoleError) {
					if (err.reason === 'emptyName') throw new ApiError(meta.errors.emptyName);
					if (err.reason === 'noSuchRole') throw new ApiError(meta.errors.noSuchRole);
					if (err.reason === 'notCommunityRole') throw new ApiError(meta.errors.accessDenied);
					if (err.reason === 'notOwnerOrAdministrator') throw new ApiError(meta.errors.notOwnerOrpermissionDenied);
				}
				throw err;
			}
		});
	}
}
