/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import { describe, expect, test, vi } from 'vitest';
import LogsEndpoint from '@/server/api/endpoints/admin/signup-ip-restriction/logs.js';

function makeLog(overrides: Record<string, unknown> = {}) {
	return {
		id: 'log1',
		createdAt: new Date('2026-01-01T00:00:00Z'),
		ip: '203.0.113.10',
		country: 'JP',
		asn: 2497,
		reasons: ['vpn'],
		decision: 'requireApproval',
		inviteBypassed: false,
		userId: 'user1',
		...overrides,
	} as any;
}

function createEndpoint(opts: {
	isAdministrator?: boolean;
	targetIsAdministrator?: boolean;
	administratorUserIds?: string[];
	canInspectTarget?: boolean;
	logs?: ReturnType<typeof makeLog>[];
} = {}) {
	const sourceLogs = opts.logs ?? [makeLog()];
	const createQueryBuilder = vi.fn(() => {
		let limit = sourceLogs.length;
		let untilId: string | undefined;
		const queryBuilder = {
			orderBy: () => queryBuilder,
			take: (value: number) => {
				limit = value;
				return queryBuilder;
			},
			andWhere: (condition: string, parameters?: Record<string, unknown>) => {
				if (condition.includes('log.id <')) untilId = parameters?.untilId as string;
				return queryBuilder;
			},
			getMany: async () => {
				const cursor = untilId;
				const rows = cursor == null ? sourceLogs : sourceLogs.filter(log => log.id < cursor);
				return rows.slice(0, limit);
			},
		};
		return queryBuilder;
	});
	const administratorUserIds = new Set(opts.administratorUserIds ?? (opts.targetIsAdministrator ? ['user1'] : []));
	const endpoint = new LogsEndpoint(
		{ createQueryBuilder } as any,
		{ findOneBy: vi.fn(async (where: { id: string }) => ({ id: where.id })) } as any,
		{
			isAdministrator: vi.fn(async (user: { id: string }) => {
				if (user.id === 'admin1') return opts.isAdministrator ?? false;
				return administratorUserIds.has(user.id);
			}),
			canOperateOnModerationTarget: vi.fn(async () => opts.canInspectTarget ?? true),
		} as any,
	);
	return { endpoint, createQueryBuilder };
}

describe('admin/signup-ip-restriction/logs', () => {
	test('moderator receives network reasons for an inspectable user without raw IP', async () => {
		const { endpoint } = createEndpoint();
		const res = await endpoint.exec({ userId: 'user1' }, { id: 'moderator1' } as any, null);

		expect(res[0].reasons).toEqual(['vpn']);
		expect(res[0].country).toBe('JP');
		expect(res[0].ip).toBeNull();
	});

	test('moderator cannot list signup network logs across users', async () => {
		const { endpoint } = createEndpoint();

		await expect(endpoint.exec({}, { id: 'moderator1' } as any, null)).rejects.toMatchObject({
			code: 'USER_ID_REQUIRED',
		});
	});

	test('moderator cannot inspect an administrator signup network log', async () => {
		const { endpoint } = createEndpoint({ canInspectTarget: false });

		await expect(endpoint.exec({ userId: 'user1' }, { id: 'moderator1' } as any, null)).rejects.toMatchObject({
			code: 'CANNOT_SHOW_ADMINISTRATOR',
		});
	});

	test('admin with native credential receives raw IP', async () => {
		const { endpoint } = createEndpoint({ isAdministrator: true });
		const res = await endpoint.exec({}, { id: 'admin1' } as any, null);

		expect(res[0].ip).toBe('203.0.113.10');
	});

	test('admin access token also requires read:admin:user-ips for raw IP', async () => {
		const { endpoint } = createEndpoint({ isAdministrator: true });
		const res = await endpoint.exec({}, { id: 'admin1' } as any, { permission: ['read:admin:show-user'] } as any);

		expect(res[0].ip).toBeNull();
	});

	test('admin access token without IP permission cannot list administrator network metadata', async () => {
		const { endpoint } = createEndpoint({ isAdministrator: true, targetIsAdministrator: true });
		const res = await endpoint.exec({}, { id: 'admin1' } as any, { permission: ['read:admin:show-user'] } as any);

		expect(res).toEqual([]);
	});

	test('admin access token with IP permission can list administrator network metadata', async () => {
		const { endpoint } = createEndpoint({ isAdministrator: true, targetIsAdministrator: true });
		const res = await endpoint.exec({}, { id: 'admin1' } as any, { permission: ['read:admin:show-user', 'read:admin:user-ips'] } as any);

		expect(res).toHaveLength(1);
		expect(res[0].ip).toBe('203.0.113.10');
	});

	test('hidden administrator logs do not consume the visible page', async () => {
		const logs = [
			makeLog({ id: 'log9', userId: 'adminUser' }),
			makeLog({ id: 'log8', userId: 'user1' }),
			makeLog({ id: 'log7', userId: 'user2' }),
		];
		const { endpoint, createQueryBuilder } = createEndpoint({
			isAdministrator: true,
			administratorUserIds: ['adminUser'],
			logs,
		});

		const res = await endpoint.exec({ limit: 2 }, { id: 'admin1' } as any, { permission: ['read:admin:show-user'] } as any);

		expect(res.map((log: { id: string }) => log.id)).toEqual(['log8', 'log7']);
		expect(createQueryBuilder).toHaveBeenCalledTimes(2);
	});
});
