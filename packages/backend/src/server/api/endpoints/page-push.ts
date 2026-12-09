/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { Inject, Injectable } from '@nestjs/common';
import type { PagesRepository } from '@/models/_.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { UserBlockingService } from '@/core/UserBlockingService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { DI } from '@/di-symbols.js';
import { ApiError } from '../error.js';

export const meta = {
	requireCredential: true,
	secure: true,

	// ページ ID だけで作成者のメインストリームへ任意サイズのイベントを
	// 配信できるため、回数と間隔を制限する
	limit: {
		duration: ms('1min'),
		max: 30,
		minInterval: ms('1sec') / 10,
	},

	errors: {
		noSuchPage: {
			message: 'No such page.',
			code: 'NO_SUCH_PAGE',
			id: '4a13ad31-6729-46b4-b9af-e86b265c2e74',
		},
		tooLargeVar: {
			message: 'Too large var.',
			code: 'TOO_LARGE_VAR',
			id: '7c1d3b2a-9f4e-4a1c-8e5d-2b6a9f0c1d2e',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		pageId: { type: 'string', format: 'misskey:id' },
		event: { type: 'string', maxLength: 128 },
		var: {},
	},
	required: ['pageId', 'event'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.pagesRepository)
		private pagesRepository: PagesRepository,

		private userEntityService: UserEntityService,
		private userBlockingService: UserBlockingService,
		private globalEventService: GlobalEventService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const page = await this.pagesRepository.findOneBy({ id: ps.pageId });
			if (page == null) {
				throw new ApiError(meta.errors.noSuchPage);
			}

			// 作成者にブロックされている送信者のイベントは配信しない
			if (page.userId !== me.id && await this.userBlockingService.checkBlocked(page.userId, me.id)) {
				return;
			}

			// var は型が自由なため、シリアライズ後の大きさで上限をかける。
			// 上限がないと1MB級のイベントを作成者の全接続へ流し続けられる
			if (ps.var !== undefined && JSON.stringify(ps.var ?? null).length > 32 * 1024) {
				throw new ApiError(meta.errors.tooLargeVar);
			}

			this.globalEventService.publishMainStream(page.userId, 'pageEvent', {
				pageId: ps.pageId,
				event: ps.event,
				var: ps.var,
				userId: me.id,
				user: await this.userEntityService.pack(me.id, { id: page.userId }, {
					schema: 'UserDetailed',
				}),
			});
		});
	}
}
