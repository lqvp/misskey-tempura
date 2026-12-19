/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { beforeAll, describe, test } from 'vitest';
import { api, failedApiCall, role, signup, successfulApiCall } from '../utils.js';
import type * as misskey from 'misskey-js';

describe('community role authorization', () => {
	let root: misskey.entities.SignupResponse;
	let owner: misskey.entities.SignupResponse;
	let member: misskey.entities.SignupResponse;
	let lateJoiner: misskey.entities.SignupResponse;

	beforeAll(async () => {
		root = await signup({ username: 'root' });
		owner = await signup({ username: 'communityowner' });
		member = await signup({ username: 'communitymember' });
		lateJoiner = await signup({ username: 'communitylatejoiner' });
	}, 1000 * 60 * 2);

	test('community role の join/leave/edit は集約した判定順序どおりに動く', async () => {
		const communityRole = await successfulApiCall({
			endpoint: 'roles/add',
			parameters: {
				name: 'community role',
				description: '',
				color: null,
				iconUrl: null,
				isPublic: true,
			},
			user: owner,
		}) as { id: string };

		const join = await api('roles/assign', { roleId: communityRole.id }, member);
		assert.strictEqual(join.status, 204);

		await failedApiCall({
			endpoint: 'roles/assign',
			parameters: { roleId: communityRole.id },
			user: member,
		}, {
			status: 400,
			code: 'ALREADY_ASSIGNED',
			id: 'd31c234f-fb83-47b0-bbcb-919d38bd64ec',
		});

		await failedApiCall({
			endpoint: 'roles/unassign',
			parameters: { roleId: communityRole.id },
			user: lateJoiner,
		}, {
			status: 400,
			code: 'ACCESS_DENIED',
			id: '24636eee-e8c1-493e-94b2-e16ad401e262',
		});

		const makePrivate = await api('roles/update', {
			roleId: communityRole.id,
			name: 'community role',
			description: '',
			color: null,
			iconUrl: null,
			isPublic: false,
		}, owner);
		assert.strictEqual(makePrivate.status, 204);

		await failedApiCall({
			endpoint: 'roles/assign',
			parameters: { roleId: communityRole.id },
			user: lateJoiner,
		}, {
			status: 400,
			code: 'IS_PRIVATE_ROLE',
			id: '7d8724ed-09f5-4082-a4b1-9dfab1bb3edc',
		});

		await failedApiCall({
			endpoint: 'roles/update',
			parameters: {
				roleId: communityRole.id,
				name: 'edited by non-owner',
				description: '',
				color: null,
				iconUrl: null,
				isPublic: false,
			},
			user: root,
		}, {
			status: 400,
			code: 'NOT_OWNER_OR_PERMISSION_DENIED',
			id: '73952b00-d3e3-4038-b2c6-f4b4532e3906',
		});

		const leave = await api('roles/unassign', { roleId: communityRole.id }, member);
		assert.strictEqual(leave.status, 204);

		const normalRole = await role(root, { permissionGroup: 'Normal', name: 'normal role' });
		await failedApiCall({
			endpoint: 'roles/assign',
			parameters: { roleId: normalRole.id },
			user: lateJoiner,
		}, {
			status: 400,
			code: 'ACCESS_DENIED',
			id: '25b5bc31-dc79-4ebd-9bd2-c84978fd052c',
		});
	});

	test('owner が最後のメンバーから抜けると community role が削除される', async () => {
		const soloOwner = await signup({ username: 'communitysoloowner' });
		const communityRole = await successfulApiCall({
			endpoint: 'roles/add',
			parameters: {
				name: 'solo community role',
				description: '',
				color: null,
				iconUrl: null,
				isPublic: true,
			},
			user: soloOwner,
		}) as { id: string };

		const leave = await api('roles/unassign', { roleId: communityRole.id }, soloOwner);
		assert.strictEqual(leave.status, 204);

		await failedApiCall({
			endpoint: 'roles/show',
			parameters: { roleId: communityRole.id },
			user: soloOwner,
		}, {
			status: 400,
			code: 'NO_SUCH_ROLE',
			id: 'de5502bf-009a-4639-86c1-fec349e46dcb',
		});
	});

	test('admin/roles/assign/unassign は canEditMembersByModerator の真理値表どおりに動く', async () => {
		const mainModerator = await signup({ username: 'communitymainmod' });
		const target = await signup({ username: 'communitytarget' });
		const mainModeratorRole = await role(root, { permissionGroup: 'MainModerator', name: 'main moderator role' });
		await api('admin/roles/assign', { roleId: mainModeratorRole.id, userId: mainModerator.id }, root);

		const protectedRole = await role(root, {
			name: 'protected role',
			canEditMembersByModerator: false,
		});
		const editableRole = await role(root, {
			name: 'editable role',
			canEditMembersByModerator: true,
		});

		await failedApiCall({
			endpoint: 'admin/roles/assign',
			parameters: { roleId: protectedRole.id, userId: target.id },
			user: mainModerator,
		}, {
			status: 400,
			code: 'ACCESS_DENIED',
			id: '25b5bc31-dc79-4ebd-9bd2-c84978fd052c',
		});

		const assign = await api('admin/roles/assign', { roleId: editableRole.id, userId: target.id }, mainModerator);
		assert.strictEqual(assign.status, 204);
		const unassign = await api('admin/roles/unassign', { roleId: editableRole.id, userId: target.id }, mainModerator);
		assert.strictEqual(unassign.status, 204);

		const assignByAdmin = await api('admin/roles/assign', { roleId: protectedRole.id, userId: target.id }, root);
		assert.strictEqual(assignByAdmin.status, 204);
		const unassignByAdmin = await api('admin/roles/unassign', { roleId: protectedRole.id, userId: target.id }, root);
		assert.strictEqual(unassignByAdmin.status, 204);
	});
});
