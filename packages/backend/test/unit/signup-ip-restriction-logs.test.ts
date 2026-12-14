/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import { describe, expect, test, vi } from 'vitest';
import LogsEndpoint from '@/server/api/endpoints/admin/signup-ip-restriction/logs.js';

function createEndpoint(opts: { isAdministrator?: boolean; targetIsAdministrator?: boolean; canInspectTarget?: boolean } = {}) {
	const log = {
		id: 'log1',
		createdAt: new Date('2026-01-01T00:00:00Z'),
		ip: '203.0.113.10',
		country: 'JP',
		asn: 2497,
		reasons: ['vpn'],
		decision: 'requireApproval',
		inviteBypassed: false,
		userId: 'user1',
	};
	let excludedByAdministratorQuery = false;
	const queryBuilder = {
		orderBy: () => queryBuilder,
		take: () => queryBuilder,
		andWhere: (condition: string, parameters?: Record<string, unknown>) => {
			if (condition.includes('NOT IN') && Array.isArray(parameters?.administratorIds) && parameters.administratorIds.includes(log.userId)) {
				excludedByAdministratorQuery = true;
			}
			return queryBuilder;
		},
		getMany: async () => excludedByAdministratorQuery ? [] : [log],
	};
	const endpoint = new LogsEndpoint(
		{ rootUserId: null } as any,
		{ createQueryBuilder: () => queryBuilder } as any,
		{ findOneBy: vi.fn(async () => ({ id: 'user1' })) } as any,
		{
			isAdministrator: vi.fn(async (user: { id: string }) => {
				if (user.id === 'admin1') return opts.isAdministrator ?? false;
				if (user.id === 'user1') return opts.targetIsAdministrator ?? false;
				return false;
			}),
			canOperateOnModerationTarget: vi.fn(async () => opts.canInspectTarget ?? true),
			getAdministratorIds: vi.fn(async () => opts.targetIsAdministrator ? ['user1'] : []),
		} as any,
	);
	return endpoint;
}

describe('admin/signup-ip-restriction/logs', () => {
	test('moderator receives network reasons for an inspectable user without raw IP', async () => {
		const endpoint = createEndpoint();
		const res = await endpoint.exec({ userId: 'user1' }, { id: 'moderator1' } as any, null);

		expect(res[0].reasons).toEqual(['vpn']);
		expect(res[0].country).toBe('JP');
		expect(res[0].ip).toBeNull();
	});

	test('moderator cannot list signup network logs across users', async () => {
		const endpoint = createEndpoint();

		await expect(endpoint.exec({}, { id: 'moderator1' } as any, null)).rejects.toMatchObject({
			code: 'USER_ID_REQUIRED',
		});
	});

	test('moderator cannot inspect an administrator signup network log', async () => {
		const endpoint = createEndpoint({ canInspectTarget: false });

		await expect(endpoint.exec({ userId: 'user1' }, { id: 'moderator1' } as any, null)).rejects.toMatchObject({
			code: 'CANNOT_SHOW_ADMINISTRATOR',
		});
	});

	test('admin with native credential receives raw IP', async () => {
		const endpoint = createEndpoint({ isAdministrator: true });
		const res = await endpoint.exec({}, { id: 'admin1' } as any, null);

		expect(res[0].ip).toBe('203.0.113.10');
	});

	test('admin access token also requires read:admin:user-ips for raw IP', async () => {
		const endpoint = createEndpoint({ isAdministrator: true });
		const res = await endpoint.exec({}, { id: 'admin1' } as any, { permission: ['read:admin:show-user'] } as any);

		expect(res[0].ip).toBeNull();
	});

	test('admin access token without IP permission cannot list administrator network metadata', async () => {
		const endpoint = createEndpoint({ isAdministrator: true, targetIsAdministrator: true });
		const res = await endpoint.exec({}, { id: 'admin1' } as any, { permission: ['read:admin:show-user'] } as any);

		expect(res).toEqual([]);
	});

	test('admin access token with IP permission can list administrator network metadata', async () => {
		const endpoint = createEndpoint({ isAdministrator: true, targetIsAdministrator: true });
		const res = await endpoint.exec({}, { id: 'admin1' } as any, { permission: ['read:admin:show-user', 'read:admin:user-ips'] } as any);

		expect(res).toHaveLength(1);
		expect(res[0].ip).toBe('203.0.113.10');
	});
});
