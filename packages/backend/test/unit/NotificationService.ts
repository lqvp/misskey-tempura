/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { NotificationService } from '@/core/NotificationService.js';
import type { MiNotification } from '@/models/Notification.js';

function notification(id: string, notifierId: string): MiNotification {
	return {
		id,
		createdAt: new Date().toISOString(),
		type: 'follow',
		notifierId,
	} as unknown as MiNotification;
}

describe('NotificationService', () => {
	test('getNotifications fills pages after invalid notifiers are filtered', async () => {
		const pages = [
			['30-0', notification('n3', 'blocked')],
			['20-0', notification('n2', 'blocked')],
			['10-0', notification('n1', 'allowed')],
		];
		const chunkedPages = [pages.slice(0, 2), pages.slice(2)];
		let call = 0;
		const xrevrange = vi.fn(async () => {
			const page = chunkedPages[call++] ?? [];
			return page.map(([id, value]) => [id, ['data', JSON.stringify(value)]]);
		});
		const service: any = Object.assign(Object.create(NotificationService.prototype), {
			redisClient: { xrevrange },
			notificationEntityService: {
				filterValidNotifier: async (notifications: MiNotification[]) => notifications.filter(x => !('notifierId' in x) || x.notifierId !== 'blocked'),
			},
		});

		const result = await service.getNotifications('me', { limit: 2 });

		expect(result.map((x: MiNotification) => x.id)).toEqual(['n1']);
		expect(xrevrange).toHaveBeenCalledTimes(2);
	});

	test('getNotifications keeps fetching until the requested limit is filled', async () => {
		const stream = [
			notification('n4', 'blocked'),
			notification('n3', 'blocked'),
			notification('n2', 'allowed'),
			notification('n1', 'allowed'),
		];
		const chunks = [stream.slice(0, 2), stream.slice(2)];
		let call = 0;
		const xrevrange = vi.fn(async () => {
			const page = chunks[call++] ?? [];
			return page.map((value, index) => [`${40 - (call * 2) + index}-0`, ['data', JSON.stringify(value)]]);
		});
		const service: any = Object.assign(Object.create(NotificationService.prototype), {
			redisClient: { xrevrange },
			notificationEntityService: {
				filterValidNotifier: async (notifications: MiNotification[]) => notifications.filter(x => !('notifierId' in x) || x.notifierId !== 'blocked'),
			},
		});

		const result = await service.getNotifications('me', { limit: 2 });

		expect(result.map((x: MiNotification) => x.id)).toEqual(['n2', 'n1']);
		expect(xrevrange).toHaveBeenCalledTimes(2);
	});
});
