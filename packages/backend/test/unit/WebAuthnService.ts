/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import { beforeEach, describe, expect, test, vi } from 'vitest';
import { mockDeep } from 'vitest-mock-extended';
import type { Redis } from 'ioredis';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import type { Config } from '@/config.js';
import type { MiMeta, MiUserSecurityKey, UserSecurityKeysRepository } from '@/models/_.js';
import { WebAuthnService } from '@/core/WebAuthnService.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';

const library = vi.hoisted(() => ({
	loaded: false,
	generateRegistrationOptions: vi.fn(),
	generateAuthenticationOptions: vi.fn(),
	verifyRegistrationResponse: vi.fn(),
	verifyAuthenticationResponse: vi.fn(),
}));

vi.mock('@simplewebauthn/server', () => {
	library.loaded = true;
	return library;
});

describe('WebAuthnService lazy dependencies', () => {
	const redis = mockDeep<Redis>();
	const repository = mockDeep<UserSecurityKeysRepository>();
	const service = new WebAuthnService(
		mockDeep<Config>({ url: 'https://example.com', hostname: 'example.com', host: 'example.com' }),
		mockDeep<MiMeta>({ name: 'Example' }),
		redis,
		repository,
	);
	const response = mockDeep<AuthenticationResponseJSON>({ id: 'key' });
	const key = mockDeep<MiUserSecurityKey>({ id: 'key', userId: 'user', publicKey: 'AQID', counter: 1, transports: ['internal'] });

	beforeEach(() => {
		vi.clearAllMocks();
		repository.findBy.mockResolvedValue([key]);
		repository.findOneBy.mockResolvedValue(key);
		redis.get.mockResolvedValue('challenge');
		redis.getdel.mockResolvedValue('challenge');
		library.generateRegistrationOptions.mockResolvedValue({ challenge: 'registration' });
		library.generateAuthenticationOptions.mockResolvedValue({ challenge: 'authentication' });
		library.verifyAuthenticationResponse.mockResolvedValue({
			verified: true,
			authenticationInfo: { newCounter: 2, credentialDeviceType: 'singleDevice', credentialBackedUp: false },
		});
	});

	test('synchronous relying-party lookup does not import WebAuthn', () => {
		expect(service.getRelyingParty()).toMatchObject({ rpId: 'example.com', rpName: 'Example' });
		expect(library.loaded).toBe(false);
	});

	test('generates registration options and stores the challenge', async () => {
		await expect(service.initiateRegistration('user', 'username')).resolves.toEqual({ challenge: 'registration' });
		expect(library.generateRegistrationOptions).toHaveBeenCalledWith(expect.objectContaining({ userID: new TextEncoder().encode('user') }));
		expect(redis.setex).toHaveBeenCalledWith('webauthn:registrationChallenge:user', 90, 'registration');
	});

	test('verifies registration and returns the credential', async () => {
		library.verifyRegistrationResponse.mockResolvedValueOnce({
			verified: true,
			registrationInfo: {
				credential: { id: 'key', publicKey: new Uint8Array([1]), counter: 0 },
				fmt: 'none',
			},
		});
		const registration: RegistrationResponseJSON = {
			id: 'key',
			rawId: 'key',
			response: { clientDataJSON: '', attestationObject: '', transports: ['internal'] },
			clientExtensionResults: {},
			type: 'public-key',
		};
		await expect(service.verifyRegistration('user', registration)).resolves.toMatchObject({ credentialID: 'key', fmt: 'none', transports: ['internal'] });
		expect(redis.getdel).toHaveBeenCalledWith('webauthn:registrationChallenge:user');
		expect(redis.del).not.toHaveBeenCalled();
	});

	test('rejects registration without a challenge', async () => {
		redis.getdel.mockResolvedValueOnce(null);
		await expect(service.verifyRegistration('user', mockDeep<RegistrationResponseJSON>())).rejects.toThrow('challenge not found');
		expect(library.verifyRegistrationResponse).not.toHaveBeenCalled();
	});

	test('generates authentication options for an existing key', async () => {
		await expect(service.initiateAuthentication('user')).resolves.toEqual({ challenge: 'authentication' });
		expect(redis.setex).toHaveBeenCalledWith('webauthn:authenticationChallenge:user', 90, 'authentication');
	});

	test('rejects authentication options for an empty key list', async () => {
		repository.findBy.mockResolvedValueOnce([]);
		await expect(service.initiateAuthentication('user')).rejects.toThrow('no keys found');
		expect(library.generateAuthenticationOptions).not.toHaveBeenCalled();
	});

	test('generates passkey options and stores the challenge', async () => {
		await expect(service.initiateSignInWithPasskeyAuthentication('context')).resolves.toEqual({ challenge: 'authentication' });
		expect(redis.setex).toHaveBeenCalledWith('webauthn:passkeyChallenge:context', 90, 'authentication');
	});

	test('verifies passkey sign-in and updates the counter', async () => {
		await expect(service.verifySignInWithPasskeyAuthentication('context', response)).resolves.toBe('user');
		expect(repository.update).toHaveBeenCalledWith({ id: 'key' }, expect.objectContaining({ counter: 2 }));
	});

	test('returns null for an unverified passkey', async () => {
		library.verifyAuthenticationResponse.mockResolvedValueOnce({ verified: false });
		await expect(service.verifySignInWithPasskeyAuthentication('context', response)).resolves.toBeNull();
		expect(repository.update).not.toHaveBeenCalled();
	});

	test('verifies authentication for an existing key', async () => {
		await expect(service.verifyAuthentication('user', response)).resolves.toBe(true);
		expect(repository.update).toHaveBeenCalledWith({ id: 'key', userId: 'user' }, expect.objectContaining({ counter: 2 }));
	});

	test('migrates a legacy EC key with lazily loaded CBOR helpers', async () => {
		const legacyKey = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url');
		repository.findOneBy.mockResolvedValueOnce({ ...key, publicKey: legacyKey, counter: 0 });
		await expect(service.verifyAuthentication('user', response)).resolves.toBe(true);
		expect(repository.update).toHaveBeenCalledWith({ id: 'key', userId: 'user' }, expect.objectContaining({ publicKey: expect.not.stringMatching(legacyKey) }));
	});

	test('returns false for unverified authentication', async () => {
		library.verifyAuthenticationResponse.mockResolvedValueOnce({ verified: false });
		await expect(service.verifyAuthentication('user', response)).resolves.toBe(false);
	});

	test('preserves verification failure handling', async () => {
		library.verifyAuthenticationResponse.mockRejectedValueOnce(new Error('invalid signature'));
		const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
		await expect(service.verifyAuthentication('user', response)).rejects.toThrow('verification failed');
		errorLog.mockRestore();
	});
});

// 2023.9.0 より前の形式 (0x04 || x || y を base64url にしたもの) の公開鍵
const legacyPublicKey = Buffer.concat([
	Buffer.from([0x04]),
	Buffer.from('4932eaacc657565705e4287e7870ce3aad55545d99d35a98a472dc52880cfc8f', 'hex'),
	Buffer.from('5ca68303bf2c0433473e3d5cb8586bc2c8c43a4945a496fce8dbeda8b23ab0b1', 'hex'),
]).toString('base64url');

function createService(initialKeys: Partial<MiUserSecurityKey>[]) {
	const keys = initialKeys.map(k => ({ ...k }));
	const userSecurityKeysRepository = {
		findOneBy: vi.fn(async (where: { id?: string; userId?: string }) => {
			return keys.find(k => (where.id === undefined || k.id === where.id) && (where.userId === undefined || k.userId === where.userId)) ?? null;
		}),
		update: vi.fn(async () => ({ affected: 1 })),
	};
	const redisClient = {
		getdel: vi.fn(async () => 'challenge'),
	};
	const config = { url: 'https://example.com', hostname: 'example.com', host: 'example.com' } as Config;
	const meta = { name: null, iconUrl: null } as MiMeta;

	const service = new WebAuthnService(
		config,
		meta,
		redisClient as unknown as Redis,
		userSecurityKeysRepository as unknown as UserSecurityKeysRepository,
	);

	return { service, userSecurityKeysRepository };
}

const keys: Partial<MiUserSecurityKey>[] = [
	{ id: 'legacy-key', userId: 'user', publicKey: legacyPublicKey, counter: 0 },
	{ id: 'other-key', userId: 'user', publicKey: 'pQECAyYgASFYIA', counter: 7 },
];

describe('WebAuthnService', () => {
	beforeEach(() => {
		// lazy dependencies のテストが設定したモックを引き継がず、検証失敗を再現する
		library.verifyRegistrationResponse.mockRejectedValue(new Error('invalid registration response'));
		library.verifyAuthenticationResponse.mockRejectedValue(new Error('invalid authentication response'));
	});

	describe('verifyAuthentication', () => {
		test.each([
			{ label: 'id がない', response: {} },
			{ label: 'id が空文字列', response: { id: '' } },
			{ label: 'id が文字列でない', response: { id: 1 } },
		])('$label 応答は鍵を参照せずに拒否する', async ({ response }) => {
			const { service, userSecurityKeysRepository } = createService(keys);

			await expect(service.verifyAuthentication('user', response as unknown as AuthenticationResponseJSON)).rejects.toThrow(IdentifiableError);
			expect(userSecurityKeysRepository.findOneBy).not.toHaveBeenCalled();
			expect(userSecurityKeysRepository.update).not.toHaveBeenCalled();
		});

		test('検証に失敗したときは鍵を更新しない', async () => {
			const { service, userSecurityKeysRepository } = createService(keys);
			const response = {
				id: 'legacy-key',
				rawId: 'legacy-key',
				type: 'public-key',
				clientExtensionResults: {},
				response: {
					clientDataJSON: '',
					authenticatorData: '',
					signature: '',
				},
			} as AuthenticationResponseJSON;

			await expect(service.verifyAuthentication('user', response)).rejects.toThrow(IdentifiableError);
			expect(userSecurityKeysRepository.findOneBy).toHaveBeenCalledWith({ id: 'legacy-key', userId: 'user' });
			expect(userSecurityKeysRepository.update).not.toHaveBeenCalled();
		});
	});

	describe('verifySignInWithPasskeyAuthentication', () => {
		test('id がない応答は鍵を参照せずに拒否する', async () => {
			const { service, userSecurityKeysRepository } = createService(keys);

			await expect(service.verifySignInWithPasskeyAuthentication('context', {} as AuthenticationResponseJSON)).rejects.toThrow(IdentifiableError);
			expect(userSecurityKeysRepository.findOneBy).not.toHaveBeenCalled();
			expect(userSecurityKeysRepository.update).not.toHaveBeenCalled();
		});
	});
});
