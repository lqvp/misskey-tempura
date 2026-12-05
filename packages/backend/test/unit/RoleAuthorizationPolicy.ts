/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import {
	canManageRoleMembers,
	canOperateOnModerationTarget,
	canUseRolePolicy,
	deriveLegacyPermissionFlags,
	getCommunityRoleEditRejection,
	getCommunityRoleJoinRejection,
	getCommunityRoleLeaveRejection,
	getModerationTierFromRoles,
	getModeratorListingPermissionGroups,
	permissionGroupSatisfiesModerationRequirement,
	satisfiesModerationRequirement,
	type ModerationRequirement,
	type ModerationTier,
} from '@tempura/backend/core/RoleAuthorizationPolicy.js';
import type { RolePermissionGroupValue } from '@/models/Role.js';

function rolesOf(...groups: RolePermissionGroupValue[]) {
	return groups.map(permissionGroup => ({ permissionGroup }));
}

describe('RoleAuthorizationPolicy', () => {
	describe('moderation tier', () => {
		test.each([
			{ label: 'ロールなし', groups: [] as RolePermissionGroupValue[], isRoot: false, expected: 'none' },
			{ label: 'Normal', groups: ['Normal'] as RolePermissionGroupValue[], isRoot: false, expected: 'none' },
			{ label: 'Community', groups: ['Community'] as RolePermissionGroupValue[], isRoot: false, expected: 'none' },
			{ label: 'ModeratorはsubModerator', groups: ['Moderator'] as RolePermissionGroupValue[], isRoot: false, expected: 'subModerator' },
			{ label: 'MainModeratorはmainModerator', groups: ['MainModerator'] as RolePermissionGroupValue[], isRoot: false, expected: 'mainModerator' },
			{ label: 'Adminはadministrator', groups: ['Admin'] as RolePermissionGroupValue[], isRoot: false, expected: 'administrator' },
			{ label: 'subとmainならmain', groups: ['Moderator', 'MainModerator'] as RolePermissionGroupValue[], isRoot: false, expected: 'mainModerator' },
			{ label: 'subとadminならadmin', groups: ['Moderator', 'Admin'] as RolePermissionGroupValue[], isRoot: false, expected: 'administrator' },
			{ label: 'rootはロールなしでもadministrator', groups: [] as RolePermissionGroupValue[], isRoot: true, expected: 'administrator' },
		])('$label', ({ groups, isRoot, expected }) => {
			expect(getModerationTierFromRoles(rolesOf(...groups), { isRoot })).toBe(expected);
		});

		test('requirement真理値表: subModeratorはsubModeratorOrAboveにだけ含まれる', () => {
			const truthTable: Array<[ModerationTier, ModerationRequirement, boolean]> = [
				['none', 'subModeratorOrAbove', false],
				['none', 'mainModeratorOrAbove', false],
				['none', 'administrator', false],
				['subModerator', 'subModeratorOrAbove', true],
				['subModerator', 'mainModeratorOrAbove', false],
				['subModerator', 'administrator', false],
				['mainModerator', 'subModeratorOrAbove', true],
				['mainModerator', 'mainModeratorOrAbove', true],
				['mainModerator', 'administrator', false],
				['administrator', 'subModeratorOrAbove', true],
				['administrator', 'mainModeratorOrAbove', true],
				['administrator', 'administrator', true],
			];

			for (const [tier, requirement, expected] of truthTable) {
				expect(satisfiesModerationRequirement(tier, requirement), `${tier} / ${requirement}`).toBe(expected);
			}
		});

		test('permissionGroup単体のrequirement判定も同じ包含関係になる', () => {
			expect(permissionGroupSatisfiesModerationRequirement('Moderator', 'subModeratorOrAbove')).toBe(true);
			expect(permissionGroupSatisfiesModerationRequirement('Moderator', 'mainModeratorOrAbove')).toBe(false);
			expect(permissionGroupSatisfiesModerationRequirement('MainModerator', 'mainModeratorOrAbove')).toBe(true);
			expect(permissionGroupSatisfiesModerationRequirement('MainModerator', 'administrator')).toBe(false);
			expect(permissionGroupSatisfiesModerationRequirement('Admin', 'administrator')).toBe(true);
		});

		test('requiredRolePolicy真理値表: ポリシー未付与を通せるのはadministratorだけ', () => {
			expect(canUseRolePolicy(true, 'none')).toBe(true);
			expect(canUseRolePolicy(false, 'none')).toBe(false);
			expect(canUseRolePolicy(false, 'subModerator')).toBe(false);
			expect(canUseRolePolicy(false, 'mainModerator')).toBe(false);
			expect(canUseRolePolicy(false, 'administrator')).toBe(true);
		});

		test('後方互換フラグ真理値表: role.isModeratorはsubModeratorを含む', () => {
			expect(deriveLegacyPermissionFlags('Admin')).toEqual({ isAdministrator: true, isModerator: true });
			expect(deriveLegacyPermissionFlags('MainModerator')).toEqual({ isAdministrator: false, isModerator: true });
			expect(deriveLegacyPermissionFlags('Moderator')).toEqual({ isAdministrator: false, isModerator: true });
			expect(deriveLegacyPermissionFlags('Normal')).toEqual({ isAdministrator: false, isModerator: false });
			expect(deriveLegacyPermissionFlags('Community')).toEqual({ isAdministrator: false, isModerator: false });
		});

		test('moderator listingはincludeAdmins=falseでもsubModeratorを含む', () => {
			expect(getModeratorListingPermissionGroups(false)).toEqual(['Moderator', 'MainModerator']);
			expect(getModeratorListingPermissionGroups(true)).toEqual(['Moderator', 'MainModerator', 'Admin']);
		});
	});

	describe('role member management', () => {
		test.each([
			{ canEdit: false, actorTier: 'none' as ModerationTier, expected: false },
			{ canEdit: false, actorTier: 'subModerator' as ModerationTier, expected: false },
			{ canEdit: false, actorTier: 'mainModerator' as ModerationTier, expected: false },
			{ canEdit: false, actorTier: 'administrator' as ModerationTier, expected: true },
			{ canEdit: true, actorTier: 'none' as ModerationTier, expected: false },
			{ canEdit: true, actorTier: 'subModerator' as ModerationTier, expected: false },
			{ canEdit: true, actorTier: 'mainModerator' as ModerationTier, expected: true },
			{ canEdit: true, actorTier: 'administrator' as ModerationTier, expected: true },
		])('canEditMembersByModerator=$canEdit actor=$actorTier', ({ canEdit, actorTier, expected }) => {
			expect(canManageRoleMembers(actorTier, { canEditMembersByModerator: canEdit })).toBe(expected);
		});
	});

	describe('community role membership', () => {
		test('join真理値表', () => {
			expect(getCommunityRoleJoinRejection({ permissionGroup: 'Normal', isPublic: true }, true)).toBe('notCommunityRole');
			expect(getCommunityRoleJoinRejection({ permissionGroup: 'Community', isPublic: false }, true)).toBe('privateCommunityRole');
			expect(getCommunityRoleJoinRejection({ permissionGroup: 'Community', isPublic: true }, false)).toBe('rolePolicyDenied');
			expect(getCommunityRoleJoinRejection({ permissionGroup: 'Community', isPublic: true }, true)).toBeNull();
		});

		test('leave真理値表: privateやcanAddRoles=falseでも自分の所属は外せる', () => {
			expect(getCommunityRoleLeaveRejection({ permissionGroup: 'Normal' }, true)).toBe('notCommunityRole');
			expect(getCommunityRoleLeaveRejection({ permissionGroup: 'Community' }, false)).toBe('notAssigned');
			expect(getCommunityRoleLeaveRejection({ permissionGroup: 'Community' }, true)).toBeNull();
		});

		test('edit真理値表: 所有者本人か、ownerless community roleのadministratorだけ', () => {
			expect(getCommunityRoleEditRejection({ permissionGroup: 'Normal', userId: 'owner' }, 'owner', 'administrator')).toBe('notCommunityRole');
			expect(getCommunityRoleEditRejection({ permissionGroup: 'Community', userId: null }, 'actor', 'administrator')).toBeNull();
			expect(getCommunityRoleEditRejection({ permissionGroup: 'Community', userId: null }, 'actor', 'mainModerator')).toBe('notOwnerOrAdministrator');
			expect(getCommunityRoleEditRejection({ permissionGroup: 'Community', userId: 'owner' }, 'owner', 'none')).toBeNull();
			expect(getCommunityRoleEditRejection({ permissionGroup: 'Community', userId: 'owner' }, 'other', 'administrator')).toBe('notOwnerOrAdministrator');
		});
	});

	describe('moderation target operation', () => {
		test('inspectUser真理値表: administratorの情報はadministratorだけ', () => {
			const cases = [
				{ actorTier: 'none' as ModerationTier, targetTier: 'administrator' as ModerationTier, expected: false },
				{ actorTier: 'subModerator' as ModerationTier, targetTier: 'administrator' as ModerationTier, expected: false },
				{ actorTier: 'mainModerator' as ModerationTier, targetTier: 'administrator' as ModerationTier, expected: false },
				{ actorTier: 'administrator' as ModerationTier, targetTier: 'administrator' as ModerationTier, expected: true },
				{ actorTier: 'subModerator' as ModerationTier, targetTier: 'mainModerator' as ModerationTier, expected: true },
				{ actorTier: 'none' as ModerationTier, targetTier: 'none' as ModerationTier, expected: true },
			];
			for (const c of cases) {
				expect(canOperateOnModerationTarget({ action: 'inspectUser', actorTier: c.actorTier, targetTier: c.targetTier, isSelf: false })).toBe(c.expected);
			}
		});

		test('updateUserAccount真理値表: MainModerator以上の他人はadministratorだけ、subModeratorは保護しない', () => {
			const cases = [
				{ actorTier: 'mainModerator' as ModerationTier, targetTier: 'mainModerator' as ModerationTier, isSelf: false, expected: false },
				{ actorTier: 'administrator' as ModerationTier, targetTier: 'mainModerator' as ModerationTier, isSelf: false, expected: true },
				{ actorTier: 'mainModerator' as ModerationTier, targetTier: 'administrator' as ModerationTier, isSelf: false, expected: false },
				{ actorTier: 'administrator' as ModerationTier, targetTier: 'administrator' as ModerationTier, isSelf: false, expected: true },
				{ actorTier: 'mainModerator' as ModerationTier, targetTier: 'mainModerator' as ModerationTier, isSelf: true, expected: true },
				{ actorTier: 'mainModerator' as ModerationTier, targetTier: 'subModerator' as ModerationTier, isSelf: false, expected: true },
				{ actorTier: 'subModerator' as ModerationTier, targetTier: 'subModerator' as ModerationTier, isSelf: false, expected: true },
				{ actorTier: 'none' as ModerationTier, targetTier: 'none' as ModerationTier, isSelf: false, expected: true },
			];
			for (const c of cases) {
				expect(canOperateOnModerationTarget({ action: 'updateUserAccount', ...c })).toBe(c.expected);
			}
		});

		test('resetUserCredential真理値表: administratorの認証情報は本人以外不可', () => {
			const cases = [
				{ actorTier: 'administrator' as ModerationTier, targetTier: 'administrator' as ModerationTier, isSelf: false, expected: false },
				{ actorTier: 'administrator' as ModerationTier, targetTier: 'administrator' as ModerationTier, isSelf: true, expected: true },
				{ actorTier: 'mainModerator' as ModerationTier, targetTier: 'administrator' as ModerationTier, isSelf: false, expected: false },
				{ actorTier: 'mainModerator' as ModerationTier, targetTier: 'mainModerator' as ModerationTier, isSelf: false, expected: true },
				{ actorTier: 'subModerator' as ModerationTier, targetTier: 'none' as ModerationTier, isSelf: false, expected: true },
			];
			for (const c of cases) {
				expect(canOperateOnModerationTarget({ action: 'resetUserCredential', ...c })).toBe(c.expected);
			}
		});

		test('clearUserLoginRisk真理値表: 自分は不可、administratorはadministratorだけ', () => {
			const cases = [
				{ actorTier: 'mainModerator' as ModerationTier, targetTier: 'mainModerator' as ModerationTier, isSelf: true, expected: false },
				{ actorTier: 'administrator' as ModerationTier, targetTier: 'administrator' as ModerationTier, isSelf: true, expected: false },
				{ actorTier: 'mainModerator' as ModerationTier, targetTier: 'administrator' as ModerationTier, isSelf: false, expected: false },
				{ actorTier: 'administrator' as ModerationTier, targetTier: 'administrator' as ModerationTier, isSelf: false, expected: true },
				{ actorTier: 'mainModerator' as ModerationTier, targetTier: 'mainModerator' as ModerationTier, isSelf: false, expected: true },
				{ actorTier: 'subModerator' as ModerationTier, targetTier: 'none' as ModerationTier, isSelf: false, expected: true },
			];
			for (const c of cases) {
				expect(canOperateOnModerationTarget({ action: 'clearUserLoginRisk', ...c })).toBe(c.expected);
			}
		});

		test('suspendUser真理値表: MainModerator以上は不可、subModeratorは停止できる', () => {
			const cases = [
				{ targetTier: 'none' as ModerationTier, expected: true },
				{ targetTier: 'subModerator' as ModerationTier, expected: true },
				{ targetTier: 'mainModerator' as ModerationTier, expected: false },
				{ targetTier: 'administrator' as ModerationTier, expected: false },
			];
			for (const c of cases) {
				expect(canOperateOnModerationTarget({ action: 'suspendUser', actorTier: 'administrator', targetTier: c.targetTier, isSelf: false })).toBe(c.expected);
			}
		});
	});
});
