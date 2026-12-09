/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { HistoryService } from '@/core/HistoryService.js';

export const meta = {
	tags: ['following', 'account'],
	requireCredential: true,
	requiredRolePolicy: 'canReadFollowHistory',
	kind: 'read:following',

	res: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'object',
			optional: false, nullable: false,
			properties: {
				id: {
					type: 'string',
					optional: false, nullable: false,
					format: 'id',
				},
				type: {
					type: 'string',
					optional: false, nullable: true,
					enum: ['sent', 'received', 'approved', 'rejected', 'wasApproved', 'wasRejected', 'wasBlocked', 'wasUnBlocked'],
					description: 'Filter by type of action',
				},
				fromUser: {
					type: 'object',
					optional: false, nullable: false,
				},
				toUser: {
					type: 'object',
					optional: false, nullable: false,
				},
				timestamp: {
					type: 'string',
					optional: false, nullable: false,
					format: 'date-time',
				},
			},
		},
	},

	errors: {
		writePermissionRequired: {
			message: 'write:following permission is required to delete the history.',
			code: 'WRITE_PERMISSION_REQUIRED',
			id: '7d2f1c9a-3e8b-4f6a-9c5d-2a1b8e4f6d7c',
		},
		invalidType: {
			message: 'Invalid type.',
			code: 'INVALID_TYPE',
			id: '1d7645e6-2b6d-4635-b0d8-68b6b259c8c0',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		type: {
			type: 'string',
			enum: ['sent', 'received', 'approved', 'rejected', 'wasApproved', 'wasRejected', 'wasBlocked', 'wasUnBlocked'],
			nullable: true,
			description: 'Filter by type of action',
		},
		sinceId: {
			type: 'string',
			format: 'misskey:id',
			description: 'Get history after this ID',
		},
		untilId: {
			type: 'string',
			format: 'misskey:id',
			description: 'Get history before this ID',
		},
		limit: {
			type: 'integer',
			minimum: 1,
			maximum: 100,
			default: 30,
			description: 'Number of histories to get',
		},
		delete: {
			type: 'boolean',
			default: false,
			description: 'Delete all histories',
		},
	},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> {
	constructor(
		private historyService: HistoryService,
	) {
		super(meta, paramDef, async (ps, me, token) => {
			// 履歴の削除は書き込み操作なので、アプリトークンには write 権限を要求する。
			// kind は read:following のため、ここで個別にチェックする。
			if (ps.delete && token != null && !token.permission.includes('write:following')) {
				throw new ApiError(meta.errors.writePermissionRequired);
			}
			return this.historyService.executeFollowRequestHistoryQuery(ps, me);
		});
	}
}
