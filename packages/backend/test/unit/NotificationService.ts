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
	test('getNotifications filters invalid notifiers before filling the requested page', async () => {
		const stream: [string, MiNotification][] = [
			['40-0', notification('n4', 'blocked')],
			['30-0', notification('n3', 'blocked')],
			['20-0', notification('n2', 'allowed')],
			['10-0', notification('n1', 'allowed')],
		];
		const xrevrange = vi.fn(async (_key: string, end: string, _start: string, _countToken: string, count: number) => {
			const exclusiveEnd = end.startsWith('(') ? end.slice(1) : null;
			const range = exclusiveEnd == null ? stream : stream.filter(([id]) => id < exclusiveEnd);
			return range.slice(0, count).map(([id, value]) => [id, ['data', JSON.stringify(value)]]);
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
		expect(xrevrange).toHaveBeenNthCalledWith(2, 'notificationTimeline:me', '(30-0', '-', 'COUNT', 2);
	});
});
