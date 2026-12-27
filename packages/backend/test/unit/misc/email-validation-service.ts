/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { EmailService } from '@/core/email/EmailService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { ActiveEmailValidator, type ActiveEmailValidatorOptions, type DnsClient } from '@/misc/active-email-validator.js';
import type { MiMeta } from '@/models/_.js';

function createMockDns(overrides: Partial<DnsClient> = {}): DnsClient {
	return {
		resolveMx: vi.fn().mockResolvedValue([{ exchange: 'mx.example.jp', priority: 10 }]),
		resolve4: vi.fn().mockResolvedValue(['1.1.1.1']),
		resolve6: vi.fn().mockResolvedValue([]),
		resolveTxt: vi.fn().mockResolvedValue([]),
		...overrides,
	};
}

function createMeta(overrides: Partial<MiMeta> = {}): MiMeta {
	return {
		enableActiveEmailValidation: true,
		emailWhitelist: false,
		bannedEmailDomains: [],
		emailValidationPrivacyRelayAction: 'allow',
		emailValidationRoleAccountAction: 'logOnly',
		emailValidationDnsFailureAction: 'requireApproval',
		emailValidationSmtpCatchAllAction: 'requireApproval',
		emailValidationSmtpInconclusiveAction: 'allow',
		emailValidationAllowImplicitMx: false,
		emailValidationRequireSpfOrDmarc: false,
		emailValidationEnableSmtpProbe: false,
		emailValidationAllowlistDomains: [],
		enableVerifymailApi: false,
		verifymailAuthKey: null,
		enableTruemailApi: false,
		truemailInstance: null,
		truemailAuthKey: null,
		...overrides,
	} as MiMeta;
}

function createService(meta: MiMeta, dnsClient: DnsClient, validatorOverrides: ActiveEmailValidatorOptions = {}): EmailService {
	const queryBuilder = {
		where: vi.fn().mockReturnThis(),
		andWhere: vi.fn().mockReturnThis(),
		getCount: vi.fn().mockResolvedValue(0),
	};
	const logger = {
		debug: vi.fn(),
		info: vi.fn(),
		warn: vi.fn(),
		error: vi.fn(),
	};
	const config = { host: 'misskey.example', url: 'https://misskey.example' };
	const service = new EmailService(
		config as never,
		meta,
		{ createQueryBuilder: vi.fn(() => queryBuilder) } as never,
		{ getLogger: vi.fn(() => logger) } as never,
		new UtilityService(config as never, meta),
		{} as never,
	);
	(service as unknown as { activeEmailValidator: ActiveEmailValidator }).activeEmailValidator = new ActiveEmailValidator({
		dnsClient,
		remoteDisposableListUrls: [],
		...validatorOverrides,
	});
	return service;
}

describe('EmailService.validateEmailDetailed', () => {
	test('returns requireApproval for DNS failure while keeping the address available', async () => {
		const err = new Error('temporary resolver failure') as NodeJS.ErrnoException;
		err.code = 'ETIMEOUT';
		const service = createService(createMeta(), createMockDns({
			resolveMx: vi.fn().mockRejectedValue(err),
		}));

		const res = await service.validateEmailDetailed('alice@example.jp');
		expect(res.decision).toBe('requireApproval');
		expect(res.available).toBe(true);
		expect(res.riskReasons).toEqual(['dnsFailure']);
	});

	test('returns logOnly for role accounts by default', async () => {
		const service = createService(createMeta(), createMockDns());
		const res = await service.validateEmailDetailed('support@example.jp');
		expect(res.decision).toBe('logOnly');
		expect(res.available).toBe(true);
		expect(res.riskReasons).toEqual(['roleAccount']);
	});

	test('hard-blocks disposable domains before external providers', async () => {
		const service = createService(createMeta(), createMockDns());
		const res = await service.validateEmailDetailed('spam@mailinator.com');
		expect(res.decision).toBe('block');
		expect(res.available).toBe(false);
		expect(res.reason).toBe('disposable');
	});

	test('uses an enabled external provider as a stricter evidence source', async () => {
		const meta = createMeta({
			enableVerifymailApi: true,
			verifymailAuthKey: 'key',
		});
		const service = createService(meta, createMockDns());
		(service as unknown as { verifyMail: () => Promise<{ valid: boolean; reason: string }> }).verifyMail = vi.fn().mockResolvedValue({ valid: false, reason: 'smtp' });

		const res = await service.validateEmailDetailed('alice@example.jp');
		expect(res.decision).toBe('block');
		expect(res.reason).toBe('smtp');
		expect(res.source).toBe('verifymail');
	});

	test('applies the validation allowlist to VerifyMail disposable false positives only', async () => {
		const meta = createMeta({
			enableVerifymailApi: true,
			verifymailAuthKey: 'key',
			emailValidationAllowlistDomains: ['example.jp'],
		});
		const service = createService(meta, createMockDns());
		const send = vi.fn()
			.mockResolvedValueOnce({
				json: vi.fn().mockResolvedValue({ email_address: 'alice@example.jp', domain: 'example.jp', disposable: true, mx: true }),
			})
			.mockResolvedValueOnce({
				json: vi.fn().mockResolvedValue({ email_address: 'alice@example.jp', domain: 'example.jp', disposable: true, mx: false }),
			});
		(service as unknown as { httpRequestService: { send: typeof send } }).httpRequestService = { send };

		const disposableOnly = await service.validateEmailDetailed('alice@example.jp');
		expect(disposableOnly.decision).toBe('allow');
		expect(disposableOnly.available).toBe(true);
		expect(disposableOnly.reason).toBeNull();

		const disposableWithMxFailure = await service.validateEmailDetailed('alice@example.jp');
		expect(disposableWithMxFailure.decision).toBe('block');
		expect(disposableWithMxFailure.available).toBe(false);
		expect(disposableWithMxFailure.reason).toBe('mx');
	});

	test('keeps the local decision when an external provider is inconclusive', async () => {
		const meta = createMeta({
			enableVerifymailApi: true,
			verifymailAuthKey: 'key',
		});
		const service = createService(meta, createMockDns());
		(service as unknown as { verifyMail: () => Promise<{ valid: boolean; reason: string }> }).verifyMail = vi.fn().mockResolvedValue({ valid: false, reason: 'network' });

		const res = await service.validateEmailDetailed('alice@example.jp');
		expect(res.decision).toBe('allow');
		expect(res.available).toBe(true);
		expect(res.reason).toBeNull();
		expect(res.source).toBe('verifymail');
	});

	test('encodes email addresses before calling external validation providers', async () => {
		const service = createService(createMeta(), createMockDns());
		const send = vi.fn().mockResolvedValue({
			json: vi.fn().mockResolvedValue({ email_address: 'a+b?x#y@example.jp', deliverable_email: true, mx: true }),
		});
		(service as unknown as { httpRequestService: { send: typeof send } }).httpRequestService = { send };

		await (service as unknown as { verifyMail: (email: string, key: string) => Promise<unknown> }).verifyMail('a+b?x#y@example.jp', 'key');

		expect(send).toHaveBeenCalledWith(
			'https://verifymail.io/api/a%2Bb%3Fx%23y%40example.jp?key=key',
			expect.objectContaining({ method: 'GET' }),
		);
	});

	test('encodes email addresses before calling TrueMail', async () => {
		const service = createService(createMeta(), createMockDns());
		const send = vi.fn().mockResolvedValue({
			json: vi.fn().mockResolvedValue({ email: 'a+b?x#y@example.jp', success: true }),
		});
		(service as unknown as { httpRequestService: { send: typeof send } }).httpRequestService = { send };

		await (service as unknown as { trueMail: (instance: string, email: string, key: string) => Promise<unknown> }).trueMail('https://truemail.example/verify', 'a+b?x#y@example.jp', 'key');

		expect(send).toHaveBeenCalledWith(
			'https://truemail.example/verify?email=a%2Bb%3Fx%23y%40example.jp',
			expect.objectContaining({ method: 'POST' }),
		);
	});

	test('account validation uses the SMTP probe setting outside the public availability endpoint', async () => {
		const smtpProbe = vi.fn().mockResolvedValue({ status: 'valid', catchAll: false });
		const service = createService(createMeta({
			emailValidationEnableSmtpProbe: true,
		}), createMockDns(), { smtpProbe });

		const res = await service.validateEmailForAccount('alice@example.jp');
		expect(res.available).toBe(true);
		expect(smtpProbe).toHaveBeenCalledTimes(1);
	});

	test('can skip external providers for lightweight availability checks', async () => {
		const meta = createMeta({
			enableVerifymailApi: true,
			verifymailAuthKey: 'key',
		});
		const service = createService(meta, createMockDns());
		const verifyMail = vi.fn().mockResolvedValue({ valid: false, reason: 'smtp' });
		(service as unknown as { verifyMail: typeof verifyMail }).verifyMail = verifyMail;

		const res = await service.validateEmailDetailed('alice@example.jp', { includeExternalProviders: false });
		expect(res.decision).toBe('allow');
		expect(res.available).toBe(true);
		expect(verifyMail).not.toHaveBeenCalled();
	});
});
