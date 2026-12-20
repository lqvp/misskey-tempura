/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import type { MiMeta } from '@/models/_.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { UserSearchService } from '@/core/UserSearchService.js';
import { DI } from '@/di-symbols.js';

export const meta = {
	anonymousAccess: {
		flag: 'allowAnonymousUserSearchByUsernameAndHost',
		deny: { type: 'emptyArray' },
	},
	tags: ['users'],

	requireCredential: false,

	description: 'Search for a user by username and/or host.',

	res: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'object',
			optional: false, nullable: false,
			ref: 'User',
		},
	},
} as const;

export const paramDef = {
	allOf: [
		{
			anyOf: [
				{
					type: 'object',
					properties: {
						username: { type: 'string', nullable: true },
					},
					required: ['username'],
				},
				{
					type: 'object',
					properties: {
						host: { type: 'string', nullable: true },
					},
					required: ['host'],
				},
			],
		},
		{
			type: 'object',
			properties: {
				limit: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
				detail: { type: 'boolean', default: true },
			},
		},
	],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.meta)
		private serverSettings: MiMeta,

		private userSearchService: UserSearchService,
	) {
		super(meta, paramDef, async (ps, me) => {
			// 訪問者への公開範囲が 'none' の間は匿名には返さない(users/search と同じ訪問者ポリシーの扱い)
			if (me == null && this.serverSettings.ugcVisibilityForVisitor === 'none') {
				return [];
			}

			const users = await this.userSearchService.searchByUsernameAndHost({
				username: 'username' in ps ? ps.username : undefined,
				host: 'host' in ps ? ps.host : undefined,
			}, {
				limit: ps.limit,
				detail: ps.detail,
			}, me);

			// 'local' の間は匿名の結果からリモートユーザーを除く(users/search と同じ扱い)
			if (me == null && this.serverSettings.ugcVisibilityForVisitor === 'local') {
				return users.filter(u => u.host == null);
			}

			return users;
		});
	}
}
