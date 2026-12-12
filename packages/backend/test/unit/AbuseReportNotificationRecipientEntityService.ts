/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { AbuseReportNotificationRecipientEntityService } from '@/core/entities/AbuseReportNotificationRecipientEntityService.js';

describe('AbuseReportNotificationRecipientEntityService', () => {
	test('system webhook の secret を伏せる', async () => {
		const systemWebhookEntityService = {
			pack: vi.fn().mockResolvedValue({
				id: 'webhook1',
				isActive: true,
				updatedAt: new Date(0).toISOString(),
				latestSentAt: null,
				latestStatus: null,
				name: 'webhook',
				on: ['abuseReport'],
				url: 'https://example.com/webhook',
				secret: 'secret-value',
			}),
		};
		const service = new AbuseReportNotificationRecipientEntityService(
			{} as never,
			{} as never,
			systemWebhookEntityService as never,
		);

		const packed = await service.pack({
			id: 'recipient1',
			isActive: true,
			updatedAt: new Date(0),
			name: 'recipient',
			method: 'webhook',
			userId: null,
			systemWebhookId: 'webhook1',
		} as never);

		expect(packed.systemWebhook?.secret).toBe('(redacted)');
	});
});
