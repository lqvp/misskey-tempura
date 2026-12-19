/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { DI } from '@/di-symbols.js';
import { AvatarDecorationService, isImportedAvatarDecoration } from '@/core/AvatarDecorationService.js';
import { RoleService } from '@/core/RoleService.js';
import { avatarDecorationSorts, filterAvatarDecorations } from '@/misc/filter-avatar-decorations.js';

export const meta = {
	tags: ['avatar-decorations'],

	requireCredential: true,
	kind: 'read:account',

	description: 'An endpoint for searching avatar decorations. Returns a list of decorations filtered based on the query string.',

	res: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'object',
			optional: false, nullable: false,
			properties: {
				id: { type: 'string' },
				name: { type: 'string' },
				description: { type: 'string', nullable: true },
				url: { type: 'string' },
				roleIdsThatCanBeUsedThisDecoration: { type: 'array', items: { type: 'string' } },
				category: { type: 'string', optional: true, nullable: true },
				host: { type: 'string', optional: false, nullable: true },
				isRemote: { type: 'boolean', optional: false, nullable: false },
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		query: { type: 'string' },
		origin: { type: 'string', enum: ['local', 'remote', 'combined'], default: 'combined' },
		sort: { type: 'string', enum: [...avatarDecorationSorts], default: 'default' },
		host: { type: 'string', nullable: true },
		limit: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
		offset: { type: 'integer', default: 0 },
	},
	required: ['query'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private avatarDecorationService: AvatarDecorationService,
		private roleService: RoleService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const decorations = await this.avatarDecorationService.getAll(true);
			const policies = await this.roleService.getUserPolicies(me.id);

			const visibleDecorations = decorations.filter(decoration => {
				const isRemote = isImportedAvatarDecoration(decoration);
				// リモート由来のデコレーションは、利用できるユーザーにだけ返す (i/update 側でも同じ判定をしている)
				if (isRemote && !policies.canUseRemoteIconDecorations) return false;

				return !ps.host || !isRemote || decoration.host === ps.host;
			});

			// ページネーション
			const filtered = filterAvatarDecorations(visibleDecorations, { query: ps.query, origin: ps.origin, sort: ps.sort })
				.slice(ps.offset, ps.offset + ps.limit);

			return filtered.map(decoration => ({
				id: decoration.id,
				name: decoration.name,
				description: decoration.description,
				url: decoration.url,
				roleIdsThatCanBeUsedThisDecoration: decoration.roleIdsThatCanBeUsedThisDecoration,
				category: decoration.category,
				host: decoration.host,
				isRemote: decoration.isRemote,
			}));
		});
	}
}
