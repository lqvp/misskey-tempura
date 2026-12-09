/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { IsNull } from 'typeorm';
import { Inject, Injectable } from '@nestjs/common';
import type { EmojisRepository } from '@/models/_.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { RoleService } from '@/core/RoleService.js';
import { EmojiEntityService } from '@/core/entities/EmojiEntityService.js';
import { DI } from '@/di-symbols.js';

export const meta = {
	tags: ['meta'],

	requireCredential: false,
	allowGet: true,
	cacheSec: 3600,

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			emojis: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'object',
					optional: false, nullable: false,
					ref: 'EmojiSimple',
				},
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
	},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.emojisRepository)
		private emojisRepository: EmojisRepository,

		private emojiEntityService: EmojiEntityService,
		private roleService: RoleService,
	) {
		super(meta, paramDef, async (ps, me) => {

			// 匿名には非公開ロールの ID を返さない(get-avatar-decorations の vuln-0046 と同じ境界)
			const allRoles = await this.roleService.getRoles();
			const visibleRoleIds = me == null
				? new Set(allRoles.filter(role => role.isPublic).map(role => role.id))
				: null;
			const stripHiddenRoleIds = <T extends { roleIdsThatCanBeUsedThisEmojiAsReaction?: string[] }>(packed: T): T => {
				if (visibleRoleIds == null || packed.roleIdsThatCanBeUsedThisEmojiAsReaction == null) return packed;
				return {
					...packed,
					roleIdsThatCanBeUsedThisEmojiAsReaction: packed.roleIdsThatCanBeUsedThisEmojiAsReaction.filter(id => visibleRoleIds.has(id)),
				};
			};

			const emojis = await this.emojisRepository.find({
				where: {
					host: IsNull(),
				},
				order: {
					category: 'ASC',
					name: 'ASC',
				},
			});

			const packed = await this.emojiEntityService.packSimpleMany(emojis);
			return {
				emojis: packed.map(x => stripHiddenRoleIds(x as typeof x & { roleIdsThatCanBeUsedThisEmojiAsReaction?: string[] })),
			};
		});
	}
}
