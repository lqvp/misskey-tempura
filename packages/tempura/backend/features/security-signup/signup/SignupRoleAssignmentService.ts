/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { In, IsNull } from 'typeorm';
import { DI } from '@/di-symbols.js';
import { RoleService } from '@/core/RoleService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { bindThis } from '@/decorators.js';
import type { RegistrationTicketsRepository, RolesRepository, UserProfilesRepository, UsersRepository } from '@/models/_.js';
import type { MiRegistrationTicket } from '@/models/RegistrationTicket.js';
import type { MiLocalUser, MiUser } from '@/models/User.js';
import { ApiError } from '@/server/api/error.js';

export async function normalizeFixedInviteCodeRoleIds(
	roleIds: string[],
	rolesRepository: RolesRepository,
	errors: {
		noSuchRole: { message: string; code: string; id: string };
		roleNotAssignable: { message: string; code: string; id: string };
	},
): Promise<string[]> {
	const uniqueRoleIds = [...new Set(roleIds)];
	if (uniqueRoleIds.length === 0) return uniqueRoleIds;

	const roles = await rolesRepository.findBy({
		id: In(uniqueRoleIds),
	});
	if (roles.length !== uniqueRoleIds.length) {
		throw new ApiError(errors.noSuchRole);
	}
	if (roles.some(role => role.target !== 'manual')) {
		throw new ApiError(errors.roleNotAssignable);
	}
	return uniqueRoleIds;
}

@Injectable()
export class SignupRoleAssignmentService {
	constructor(
		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		@Inject(DI.rolesRepository)
		private rolesRepository: RolesRepository,

		@Inject(DI.registrationTicketsRepository)
		private registrationTicketsRepository: RegistrationTicketsRepository,

		private roleService: RoleService,
		private loggerService: LoggerService,
	) {
	}

	/**
	 * 招待コードに紐付いたロールを登録完了時に自動付与する。
	 * ロール付与に失敗しても登録自体は巻き戻さず、警告ログのみ残す。
	 */
	@bindThis
	public async assignSignupRoles(account: MiLocalUser, roleIds: string[], ticket: MiRegistrationTicket | null): Promise<void> {
		if (roleIds.length === 0) return;
		const logger = this.loggerService.getLogger('signup');

		let moderator: MiUser | null = null;
		if (ticket?.createdById != null) {
			moderator = await this.usersRepository.findOneBy({ id: ticket.createdById });
		}

		for (const roleId of roleIds) {
			try {
				// 紐付け後に conditional へ変更されたロールは明示付与の対象外とする
				const role = await this.rolesRepository.findOneBy({ id: roleId });
				if (role == null || role.target !== 'manual') {
					logger.warn(`Skipped assigning role ${roleId} to user ${account.id} on signup: role is missing or not manual`);
					continue;
				}
				await this.roleService.assign(account.id, roleId, null, moderator ?? undefined);
			} catch (err) {
				logger.warn(`Failed to assign role ${roleId} to user ${account.id} on signup: ${err instanceof Error ? err.message : String(err)}`);
			}
		}
	}

	/**
	 * 承認待ちで作成されたアカウントについて、承認完了時に保留中のロールを付与する。
	 * 付与対象は user_profile.pendingApprovalRoleIds に保持されており、処理後にクリアする。
	 */
	@bindThis
	public async assignPendingApprovalRoles(userId: MiUser['id']): Promise<void> {
		const profile = await this.userProfilesRepository.findOneBy({ userId });
		if (profile == null || profile.pendingApprovalRoleIds.length === 0) return;

		const account = await this.usersRepository.findOneBy({ id: userId, host: IsNull() });
		if (account == null) return;

		// 招待チケット経由なら発行者をモデレーションログの actor とする
		const ticket = await this.registrationTicketsRepository.findOneBy({ usedById: userId });

		// 付与後にクリアする。先に消すと中断時に未付与のロールが失われる
		await this.assignSignupRoles(account as MiLocalUser, profile.pendingApprovalRoleIds, ticket);
		await this.userProfilesRepository.update({ userId }, { pendingApprovalRoleIds: [] });
	}
}
