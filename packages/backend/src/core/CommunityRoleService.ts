/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { Brackets } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { MiRole, RoleAssignmentsRepository, RolesRepository } from '@/models/_.js';
import type { MiUser } from '@/models/User.js';
import { bindThis } from '@/decorators.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { IdService } from '@/core/IdService.js';
import { RoleService } from '@/core/RoleService.js';
import {
	getCommunityRoleEditRejection,
	getCommunityRoleJoinRejection,
	getCommunityRoleLeaveRejection,
} from '@/core/RoleAuthorizationPolicy.js';

export type CommunityRoleInput = {
	name: string;
	description: string;
	color: string | null;
	iconUrl: string | null;
	isPublic: boolean;
};

export type CommunityRoleErrorReason =
	| 'emptyName'
	| 'notAllowed'
	| 'noSuchRole'
	| 'notCommunityRole'
	| 'privateCommunityRole'
	| 'rolePolicyDenied'
	| 'notAssigned'
	| 'notOwnerOrAdministrator'
	| 'alreadyAssigned';

export class CommunityRoleError extends Error {
	constructor(public readonly reason: CommunityRoleErrorReason) {
		super(reason);
	}
}

@Injectable()
export class CommunityRoleService {
	constructor(
		@Inject(DI.rolesRepository)
		private rolesRepository: RolesRepository,

		@Inject(DI.roleAssignmentsRepository)
		private roleAssignmentsRepository: RoleAssignmentsRepository,

		private globalEventService: GlobalEventService,
		private idService: IdService,
		private roleService: RoleService,
	) {
	}

	@bindThis
	public async create(me: MiUser, input: CommunityRoleInput): Promise<MiRole> {
		if (input.name.trim().length === 0) throw new CommunityRoleError('emptyName');

		const policies = await this.roleService.getUserPolicies(me.id);
		if (!policies.canCreateRole) throw new CommunityRoleError('notAllowed');

		const date = new Date();
		const created = await this.rolesRepository.insertOne({
			id: this.idService.gen(),
			updatedAt: date,
			lastUsedAt: date,
			name: input.name,
			description: input.description,
			color: input.color,
			iconUrl: input.iconUrl,
			target: 'manual',
			condFormula: {},
			isPublic: input.isPublic,
			permissionGroup: 'Community',
			isExplorable: true,
			isRainbow: false,
			asBadge: input.iconUrl != null,
			canEditMembersByModerator: true,
			displayOrder: 0,
			policies: {},
			userId: me.id,
		});

		this.globalEventService.publishInternalEvent('roleCreated', created);

		await this.roleService.assign(me.id, created.id, null);

		return created;
	}

	@bindThis
	public async update(me: MiUser, roleId: MiRole['id'], input: CommunityRoleInput): Promise<void> {
		if (input.name.trim().length === 0) throw new CommunityRoleError('emptyName');

		const role = await this.getRole(roleId);
		const rejection = getCommunityRoleEditRejection(role, me.id, await this.roleService.getModerationTier(me));
		if (rejection != null) throw new CommunityRoleError(rejection);

		await this.roleService.update(role, {
			name: input.name,
			description: input.description,
			color: input.color,
			iconUrl: input.iconUrl,
			isPublic: input.isPublic,
			asBadge: input.iconUrl != null,
		});
	}

	@bindThis
	public async join(me: MiUser, roleId: MiRole['id']): Promise<void> {
		const role = await this.getRole(roleId);
		const policies = await this.roleService.getUserPolicies(me.id);
		const rejection = getCommunityRoleJoinRejection(role, policies.canAddRoles);
		if (rejection != null) throw new CommunityRoleError(rejection);

		try {
			await this.roleService.assign(me.id, role.id, null);
		} catch (err) {
			if (err instanceof RoleService.AlreadyAssignedError) throw new CommunityRoleError('alreadyAssigned');
			throw err;
		}
	}

	@bindThis
	public async leave(me: MiUser, roleId: MiRole['id']): Promise<void> {
		const role = await this.getRole(roleId);
		const myAssign = await this.roleAssignmentsRepository.findOneBy({
			roleId: role.id,
			userId: me.id,
		});
		const rejection = getCommunityRoleLeaveRejection(role, myAssign != null);
		if (rejection != null) throw new CommunityRoleError(rejection);
		if (myAssign == null) throw new CommunityRoleError('notAssigned');

		const now = new Date();
		const assignedCount = await this.roleAssignmentsRepository.createQueryBuilder('assign')
			.where('assign.roleId = :roleId', { roleId: role.id })
			.andWhere(new Brackets(qb => {
				qb
					.where('assign.expiresAt IS NULL')
					.orWhere('assign.expiresAt > :now', { now });
			}))
			.getCount();

		const myAssignValid = myAssign.expiresAt == null || myAssign.expiresAt > now;

		if (assignedCount === 1 && role.userId === me.id && myAssignValid) {
			await this.roleService.delete(role);
			return;
		}

		try {
			await this.roleService.unassign(me.id, role.id);
		} catch (err) {
			if (err instanceof RoleService.NotAssignedError) throw new CommunityRoleError('notAssigned');
			throw err;
		}
	}

	private async getRole(roleId: MiRole['id']): Promise<MiRole> {
		const role = await this.rolesRepository.findOneBy({ id: roleId });
		if (role == null) throw new CommunityRoleError('noSuchRole');
		return role;
	}
}
