/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import ms from 'ms';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { CommunityRoleError, CommunityRoleService } from '@/core/CommunityRoleService.js';
import { RoleEntityService } from '@/core/entities/RoleEntityService.js';
import { ApiError } from '../../error.js';

export const meta = {
	tags: ['role'],

	requireCredential: true,
	kind: 'write:community-role',
	secure: true,

	// canCreateRole が既定で全ユーザーに true のため、レート制限なしでは
	// roles テーブルの無制限 INSERT (DB肥大化・DoS) が可能になる
	limit: {
		duration: ms('1day'),
		max: 10,
		minInterval: ms('1hour'),
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		ref: 'Role',
	},

	errors: {
		notAllowed: {
			message: 'You are not allowed to add role.',
			code: 'NOT_ALLOWED_ADD_ROLE',
			id: 'e4575a43-1368-49d2-84e1-61637976c918',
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
		name: { type: 'string' },
		description: { type: 'string' },
		color: { type: 'string', nullable: true },
		iconUrl: { type: 'string', nullable: true },
		isPublic: { type: 'boolean' },
	},
	required: [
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
		private roleEntityService: RoleEntityService,
	) {
		super(meta, paramDef, async (ps, me) => {
			try {
				const created = await this.communityRoleService.create(me, ps);
				return await this.roleEntityService.pack(created, me);
			} catch (err) {
				if (err instanceof CommunityRoleError) {
					if (err.reason === 'emptyName') throw new ApiError(meta.errors.emptyName);
					if (err.reason === 'notAllowed') throw new ApiError(meta.errors.notAllowed);
				}
				throw err;
			}
		});
	}
}
