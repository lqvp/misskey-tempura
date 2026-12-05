/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { MiRole, RolePermissionGroupValue } from '@/models/Role.js';

/**
 * モデレーション階級。`Moderator` はサブモデレーター、
 * `MainModerator` は従来のモデレーター権限として扱う。
 */
export type ModerationTier = 'none' | 'subModerator' | 'mainModerator' | 'administrator';

export type ModerationRequirement = 'subModeratorOrAbove' | 'mainModeratorOrAbove' | 'administrator';

const moderationTierRank: Record<ModerationTier, number> = {
	none: 0,
	subModerator: 1,
	mainModerator: 2,
	administrator: 3,
};

const minimumTierForRequirement: Record<ModerationRequirement, ModerationTier> = {
	subModeratorOrAbove: 'subModerator',
	mainModeratorOrAbove: 'mainModerator',
	administrator: 'administrator',
};

type PermissionGroupCarrier = Pick<MiRole, 'permissionGroup'>;

export function getModerationTierFromRoles(roles: PermissionGroupCarrier[], opts?: { isRoot?: boolean }): ModerationTier {
	if (opts?.isRoot === true || roles.some(role => role.permissionGroup === 'Admin')) {
		return 'administrator';
	}
	if (roles.some(role => role.permissionGroup === 'MainModerator')) {
		return 'mainModerator';
	}
	if (roles.some(role => role.permissionGroup === 'Moderator')) {
		return 'subModerator';
	}
	return 'none';
}

export function satisfiesModerationRequirement(tier: ModerationTier, requirement: ModerationRequirement): boolean {
	return moderationTierRank[tier] >= moderationTierRank[minimumTierForRequirement[requirement]];
}

export function permissionGroupSatisfiesModerationRequirement(
	permissionGroup: RolePermissionGroupValue,
	requirement: ModerationRequirement,
): boolean {
	return satisfiesModerationRequirement(getModerationTierFromRoles([{ permissionGroup }]), requirement);
}

/**
 * requiredRolePolicy のフォールバック。現行仕様では administrator だけが
 * ポリシー未付与でも要求ポリシー付き endpoint を利用できる。
 */
export function canUseRolePolicy(hasRequiredPolicy: unknown, actorTier: ModerationTier): boolean {
	return Boolean(hasRequiredPolicy) || actorTier === 'administrator';
}

/**
 * Role.isModerator / isAdministrator は外部API向けの後方互換フラグ。
 * isModerator にはサブモデレーター階級も含めるのが現行仕様。
 */
export function deriveLegacyPermissionFlags(permissionGroup: RolePermissionGroupValue): { isAdministrator: boolean; isModerator: boolean } {
	return {
		isAdministrator: permissionGroup === 'Admin',
		isModerator: permissionGroup === 'Admin' || permissionGroup === 'MainModerator' || permissionGroup === 'Moderator',
	};
}

/**
 * getModeratorIds 用のグループ集合。こちらは「モデレーション担当者一覧」なので、
 * includeAdmins=false でも MainModerator だけでなく Moderator(サブ) を含める現行仕様を維持する。
 */
export function getModeratorListingPermissionGroups(includeAdmins: boolean): RolePermissionGroupValue[] {
	return includeAdmins
		? ['Moderator', 'MainModerator', 'Admin']
		: ['Moderator', 'MainModerator'];
}

/**
 * admin/roles/assign・unassign のメンバー編集可否。
 * endpoint の requireModerator とは独立したロール単位の追加条件。
 */
export function canManageRoleMembers(actorTier: ModerationTier, role: Pick<MiRole, 'canEditMembersByModerator'>): boolean {
	if (role.canEditMembersByModerator) {
		return satisfiesModerationRequirement(actorTier, 'mainModeratorOrAbove');
	}
	return actorTier === 'administrator';
}

export type CommunityRoleJoinRejection = 'notCommunityRole' | 'privateCommunityRole' | 'rolePolicyDenied';

export function getCommunityRoleJoinRejection(
	role: Pick<MiRole, 'permissionGroup' | 'isPublic'>,
	canAddRoles: boolean,
): CommunityRoleJoinRejection | null {
	if (role.permissionGroup !== 'Community') return 'notCommunityRole';
	if (!role.isPublic) return 'privateCommunityRole';
	if (!canAddRoles) return 'rolePolicyDenied';
	return null;
}

export type CommunityRoleLeaveRejection = 'notCommunityRole' | 'notAssigned';

export function getCommunityRoleLeaveRejection(
	role: Pick<MiRole, 'permissionGroup'>,
	isAssigned: boolean,
): CommunityRoleLeaveRejection | null {
	if (role.permissionGroup !== 'Community') return 'notCommunityRole';
	if (!isAssigned) return 'notAssigned';
	return null;
}

export type CommunityRoleEditRejection = 'notCommunityRole' | 'notOwnerOrAdministrator';

/**
 * community role 本体の編集可否。
 * userId=null は管理者作成ロールなので administrator のみ、
 * userId があるロールは所有者本人のみ（管理者でも編集しない）という現行仕様。
 */
export function getCommunityRoleEditRejection(
	role: Pick<MiRole, 'permissionGroup' | 'userId'>,
	actorUserId: string,
	actorTier: ModerationTier,
): CommunityRoleEditRejection | null {
	if (role.permissionGroup !== 'Community') return 'notCommunityRole';
	if (role.userId == null) {
		return actorTier === 'administrator' ? null : 'notOwnerOrAdministrator';
	}
	return role.userId === actorUserId ? null : 'notOwnerOrAdministrator';
}

export type ModerationTargetAction =
	// admin/show-user, admin/login-risk/user-footprints
	| 'inspectUser'
	// admin/update-user-name, admin/regenerate-user-token
	| 'updateUserAccount'
	// admin/reset-password, admin/unset-mfa
	| 'resetUserCredential'
	// admin/clear-suspicious-login-flag
	| 'clearUserLoginRisk'
	// admin/suspend-user
	| 'suspendUser';

/**
 * モデレーション操作の対象ユーザー保護ルール。
 * endpoint ごとに散在していた現行仕様を写したもので、ここで変更容易にする。
 */
export function canOperateOnModerationTarget(args: {
	action: ModerationTargetAction;
	actorTier: ModerationTier;
	targetTier: ModerationTier;
	isSelf: boolean;
}): boolean {
	const { action, actorTier, targetTier, isSelf } = args;

	switch (action) {
		case 'inspectUser':
			// 管理者の詳細なモデレーション情報は管理者だけが見られる
			return targetTier !== 'administrator' || actorTier === 'administrator';
		case 'updateUserAccount':
			// 自分自身は除き、MainModerator以上を操作できるのは administrator のみ。
			// subModerator はこの保護対象に含めない。
			if (isSelf) return true;
			if (!satisfiesModerationRequirement(targetTier, 'mainModeratorOrAbove')) return true;
			return actorTier === 'administrator';
		case 'resetUserCredential':
			// 管理者の認証情報は、管理者同士でも他人のものは操作できない
			return isSelf || targetTier !== 'administrator';
		case 'clearUserLoginRisk':
			// 自分の検知フラグは解除できず、管理者のフラグは管理者だけが解除できる
			if (isSelf) return false;
			return targetTier !== 'administrator' || actorTier === 'administrator';
		case 'suspendUser':
			// MainModerator以上は停止できない。subModeratorは停止できる。
			return !satisfiesModerationRequirement(targetTier, 'mainModeratorOrAbove');
	}
}
