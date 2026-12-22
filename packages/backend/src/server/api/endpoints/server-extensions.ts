/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MetaService } from '@/core/MetaService.js';

export const meta = {
	tags: ['meta'],

	requireCredential: true,
	kind: 'read:account',

	res: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'object',
			optional: false, nullable: false,
			properties: {
				id: { type: 'string', optional: false, nullable: false },
				type: { type: 'string', optional: false, nullable: false, enum: ['css', 'plugin'] },
				name: { type: 'string', optional: false, nullable: false },
				description: { type: 'string', optional: false, nullable: true },
				author: { type: 'string', optional: false, nullable: true },
				version: { type: 'string', optional: false, nullable: false },
				source: { type: 'string', optional: false, nullable: false },
				featured: { type: 'boolean', optional: false, nullable: false },
				published: { type: 'boolean', optional: false, nullable: false },
				updatedAt: { type: 'string', optional: false, nullable: false },
			},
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
		private metaService: MetaService,
	) {
		super(meta, paramDef, async () => {
			const serverSettings = await this.metaService.fetch();
			return (serverSettings.providedClientExtensions ?? [])
				.filter(extension => extension.published)
				.map(extension => ({
					id: extension.id,
					type: extension.type,
					name: extension.name,
					description: extension.description,
					author: extension.author,
					version: extension.version,
					source: extension.source,
					featured: extension.featured,
					published: extension.published,
					updatedAt: extension.updatedAt,
				}));
		});
	}
}
