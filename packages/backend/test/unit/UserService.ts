/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { UserService } from '@/core/UserService.js';

describe('UserService revokeCredentialTokens', () => {
	test('access token を削除し native token を再発行する', async () => {
		const user = { id: 'user1', host: null, token: 'old-token' };
		const usersRepository = {
			findOneBy: vi.fn().mockResolvedValue(user),
			update: vi.fn().mockResolvedValue(undefined),
		};
		const accessTokensRepository = {
			delete: vi.fn().mockResolvedValue(undefined),
		};
		const globalEventService = {
			publishInternalEvent: vi.fn(),
			publishMainStream: vi.fn(),
		};
		const service = new UserService(
			usersRepository as never,
			{} as never,
			accessTokensRepository as never,
			{} as never,
			{} as never,
			globalEventService as never,
		);

		await service.revokeCredentialTokens(user.id);

		expect(accessTokensRepository.delete).toHaveBeenCalledWith({ userId: user.id });
		expect(usersRepository.update).toHaveBeenCalledWith(user.id, {
			token: expect.not.stringMatching(/^old-token$/),
		});
		const newToken = usersRepository.update.mock.calls[0][1].token;
		expect(globalEventService.publishInternalEvent).toHaveBeenCalledWith('userCredentialTokensRevoked', { id: user.id });
		expect(globalEventService.publishInternalEvent).toHaveBeenCalledWith('userTokenRegenerated', {
			id: user.id,
			oldToken: 'old-token',
			newToken,
		});
		expect(globalEventService.publishMainStream).toHaveBeenCalledWith(user.id, 'myTokenRegenerated');
	});

	test('ユーザーがいない場合は何もしない', async () => {
		const usersRepository = {
			findOneBy: vi.fn().mockResolvedValue(null),
			update: vi.fn(),
		};
		const accessTokensRepository = {
			delete: vi.fn(),
		};
		const service = new UserService(
			usersRepository as never,
			{} as never,
			accessTokensRepository as never,
			{} as never,
			{} as never,
			{} as never,
		);

		await service.revokeCredentialTokens('missing');

		expect(accessTokensRepository.delete).not.toHaveBeenCalled();
		expect(usersRepository.update).not.toHaveBeenCalled();
	});
});
