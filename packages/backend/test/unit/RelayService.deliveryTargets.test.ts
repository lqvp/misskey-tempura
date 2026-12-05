/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { RelayService } from '@/core/RelayService.js';
import type { DeliveryTargets } from '@tempura/shared/delivery-targets.js';

async function deliveredRelayInboxes(relayInboxes: string[], deliveryTargets: DeliveryTargets): Promise<string[]> {
	const relaysRepository = {
		findBy: vi.fn(async () => relayInboxes.map(inbox => ({ inbox, status: 'accepted' }))),
	};
	const queueService = {
		deliver: vi.fn(),
	};
	const apRendererService = {
		attachLdSignature: vi.fn(async activity => activity),
	};
	const service = new RelayService(
		relaysRepository as any,
		{} as any,
		queueService as any,
		{} as any,
		apRendererService as any,
	);

	await service.deliverToRelays({ id: 'actor', host: null }, { type: 'Create' }, deliveryTargets);
	return queueService.deliver.mock.calls.map(call => call[2]);
}

describe('RelayService deliveryTargets', () => {
	test('include は大文字小文字・空白・IDN を正規化して判定する', async () => {
		const delivered = await deliveredRelayInboxes([
			'https://allowed.example.com/inbox',
			'https://xn--r8jz45g.jp/inbox',
			'https://other.example.com/inbox',
		], {
			mode: 'include',
			hosts: [' ALLOWED.Example.com ', '例え.jp'],
		});

		expect(delivered).toEqual(['https://allowed.example.com/inbox', 'https://xn--r8jz45g.jp/inbox']);
	});

	test('既定の https ポートはポートなしと同じホストとして判定する', async () => {
		const delivered = await deliveredRelayInboxes([
			'https://allowed.example.com/inbox',
			'https://allowed.example.com:443/inbox',
		], {
			mode: 'include',
			hosts: ['allowed.example.com:443'],
		});

		expect(delivered).toEqual(['https://allowed.example.com/inbox', 'https://allowed.example.com:443/inbox']);
	});

	test('既定以外のポートがあるリレーはポートなしの指定に一致させない', async () => {
		const delivered = await deliveredRelayInboxes([
			'https://allowed.example.com/inbox',
			'https://allowed.example.com:8443/inbox',
		], {
			mode: 'include',
			hosts: ['allowed.example.com'],
		});

		expect(delivered).toEqual(['https://allowed.example.com/inbox']);

		const deliveredToPort = await deliveredRelayInboxes([
			'https://allowed.example.com:8443/inbox',
		], {
			mode: 'include',
			hosts: ['allowed.example.com:8443'],
		});

		expect(deliveredToPort).toEqual(['https://allowed.example.com:8443/inbox']);
	});

	test('exclude は正規化後に一致するリレーを除外する', async () => {
		const delivered = await deliveredRelayInboxes([
			'https://excluded.example.com/inbox',
			'https://xn--r8jz45g.jp/inbox',
			'https://other.example.com/inbox',
		], {
			mode: 'exclude',
			hosts: [' Excluded.Example.com ', '例え.jp'],
		});

		expect(delivered).toEqual(['https://other.example.com/inbox']);
	});
});
