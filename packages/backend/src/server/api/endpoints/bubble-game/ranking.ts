/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { MoreThan } from 'typeorm';
import { Endpoint } from '@/server/api/endpoint-base.js';
import type { MiMeta, BubbleGameRecordsRepository } from '@/models/_.js';
import { DI } from '@/di-symbols.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';

export const meta = {
	anonymousAccess: {
		flag: 'allowAnonymousBubbleGameRanking',
		deny: { type: 'emptyArray' },
	},
	allowGet: true,
	noStoreWhenAnonymous: true,
	cacheSec: 60,

	errors: {
	},

	res: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'object',
			optional: false, nullable: false,
			properties: {
				id: {
					type: 'string', format: 'misskey:id',
					optional: false, nullable: false,
				},
				score: {
					type: 'integer',
					optional: false, nullable: false,
				},
				user: {
					type: 'object',
					optional: true, nullable: false,
					ref: 'UserLite',
				},
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		gameMode: { type: 'string' },
	},
	required: ['gameMode'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.bubbleGameRecordsRepository)
		private bubbleGameRecordsRepository: BubbleGameRecordsRepository,

		@Inject(DI.meta)
		private serverSettings: MiMeta,

		private userEntityService: UserEntityService,
	) {
		super(meta, paramDef, async (ps, me) => {
			// 訪問者への公開範囲が 'none' の間は匿名に返さない(users/search と同じ訪問者ポリシーの扱い)
			if (me == null && this.serverSettings.ugcVisibilityForVisitor === 'none') {
				return [];
			}

			const records = await this.bubbleGameRecordsRepository.find({
				where: {
					gameMode: ps.gameMode,
					seededAt: MoreThan(new Date(Date.now() - 1000 * 60 * 60 * 24 * 7)),
				},
				order: {
					score: 'DESC',
				},
				take: 10,
				relations: { user: true },
			});

			// 'local' の間は匿名の結果からリモートユーザーを除く(users/search と同じ扱い)
			const visibleRecords = me == null && this.serverSettings.ugcVisibilityForVisitor === 'local'
				? records.filter(r => r.user != null && r.user.host == null)
				: records;

			const users = await this.userEntityService.packMany(visibleRecords.map(r => r.user!), null);

			return visibleRecords.map(r => ({
				id: r.id,
				score: r.score,
				user: users.find(u => u.id === r.user!.id),
			}));
		});
	}
}
