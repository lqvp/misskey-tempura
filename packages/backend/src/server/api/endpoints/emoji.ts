/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { IsNull } from 'typeorm';
import { Inject, Injectable } from '@nestjs/common';
import type { EmojisRepository } from '@/models/_.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { EmojiEntityService } from '@/core/entities/EmojiEntityService.js';
import { CustomEmojiService } from '@/core/CustomEmojiService.js';
import { isRemoteEmojiReferenceName } from '@/misc/remote-emoji-reference.js';
import { DI } from '@/di-symbols.js';

export const meta = {
	tags: ['meta'],

	requireCredential: false,
	allowGet: true,
	cacheSec: 3600,

	res: {
		type: 'object',
		optional: false, nullable: false,
		ref: 'EmojiDetailed',
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		name: {
			type: 'string',
		},
	},
	required: ['name'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.emojisRepository)
		private emojisRepository: EmojisRepository,

		private emojiEntityService: EmojiEntityService,
		private customEmojiService: CustomEmojiService,
	) {
		super(meta, paramDef, async (ps, me) => {
			let emoji = undefined;
			const custom = /^([\w+.-]+)(?:@([\w.-]+))?$/.exec(ps.name);
			if (custom?.[2] != null) {
				emoji = await this.emojisRepository.findOneOrFail({
					where: {
						name: custom[1],
						host: custom[2] === '.' ? IsNull() : custom[2],
					},
				});
			} else {
				emoji = await this.emojisRepository.findOneBy({
					name: ps.name,
					host: IsNull(),
				});

				// 本文用の参照は公開 `/emoji/` ルートと同じく cache 行へ解決する。
				// 同名のローカル絵文字がある場合は上の検索が優先される。
				if (emoji == null && isRemoteEmojiReferenceName(ps.name)) {
					emoji = await this.customEmojiService.resolveRemoteEmojiReference(ps.name);
				}

				emoji ??= await this.emojisRepository.findOneOrFail({
					where: {
						name: ps.name,
						host: IsNull(),
					},
				});
			}

			return this.emojiEntityService.packDetailed(emoji);
		});
	}
}
