/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { Brackets } from 'typeorm';
import { Endpoint } from '@/server/api/endpoint-base.js';
import type { RoleAssignmentsRepository, RolesRepository } from '@/models/_.js';
import { DI } from '@/di-symbols.js';
import { ApiError } from '@/server/api/error.js';
import { RoleService } from '@/core/RoleService.js';
import { getCommunityRoleLeaveRejection } from '@tempura/backend/core/RoleAuthorizationPolicy.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';

export const meta = {
	tags: ['role'],

	requireCredential: true,
	secure: true,

	kind: 'write:community-role',

	errors: {
		noSuchRole: {
			message: 'No such role.',
			code: 'NO_SUCH_ROLE',
			id: '6e519036-a70d-4c76-b679-bc8fb18194e2',
		},
		accessDenied: {
			message: 'Only administrators can edit members of the role.',
			code: 'ACCESS_DENIED',
			id: '24636eee-e8c1-493e-94b2-e16ad401e262',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		roleId: { type: 'string', format: 'misskey:id' },
	},
	required: [
		'roleId',
	],
} as const;

// eslint-disable-next-line import/no-default-export
@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> {
	constructor(
		@Inject(DI.roleAssignmentsRepository)
		private roleAssignmentsRepository: RoleAssignmentsRepository,

		@Inject(DI.rolesRepository)
		private rolesRepository: RolesRepository,

		private globalEventService: GlobalEventService,
		private roleService: RoleService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const role = await this.rolesRepository.findOneBy({ id: ps.roleId });
			if (role == null) {
				throw new ApiError(meta.errors.noSuchRole);
			}

			// キャラーがこのロールに実際にアサインされているかを確認する
			// （これがないと、唯一のメンバーを持つロールに第三者がjoin→unassign→join済み扱いで
			//  自動削除分岐に入り、他人のロールを削除できてしまう）
			const myAssign = await this.roleAssignmentsRepository.findOneBy({
				roleId: role.id,
				userId: me.id,
			});
			if (myAssign == null || getCommunityRoleLeaveRejection(role, myAssign != null) != null) {
				throw new ApiError(meta.errors.accessDenied);
			}

			const assignedCount = await this.roleAssignmentsRepository.createQueryBuilder('assign')
				.where('assign.roleId = :roleId', { roleId: role.id })
				.andWhere(new Brackets(qb => {
					qb
						.where('assign.expiresAt IS NULL')
						.orWhere('assign.expiresAt > :now', { now: new Date() });
				}))
				.getCount();

			// キャラー自身のアサインが有効期限内かも確認する。
			// creators のアサインが期限切れで assignedCount が 1 でも、
			// それは別ユーザーの有効なアサインである可能性があり、その場合は削除しない。
			const myAssignValid = myAssign.expiresAt == null || myAssign.expiresAt > new Date();

			if (assignedCount === 1) {
				// 自動削除（ロール作成者本人が、有効なアサインを持ったまま抜ける場合のみ削除する）
				if (role.userId === me.id && myAssignValid) {
					await this.rolesRepository.delete({
						id: ps.roleId,
					});
					this.globalEventService.publishInternalEvent('roleDeleted', role);
				} else {
					await this.roleService.unassign(me.id, role.id);
				}
			} else {
				await this.roleService.unassign(me.id, role.id);
			}
		});
	}
}
