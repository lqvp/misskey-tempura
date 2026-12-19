/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { ActiveEmailValidator, type DnsClient, isDefinitiveSmtpRecipientRejection, matchesDomainSet, smtpBannerInconclusiveCause } from '@/misc/active-email-validator.js';

function createMockDns(overrides: Partial<DnsClient> = {}): DnsClient {
	return {
		resolveMx: vi.fn().mockResolvedValue([{ exchange: 'mx1.example-mail.test.org', priority: 10 }]),
		resolve4: vi.fn().mockResolvedValue(['93.184.216.34']),
		resolve6: vi.fn().mockResolvedValue([]),
		resolveTxt: vi.fn().mockResolvedValue([['v=spf1 include:_spf.example-mail.test.org ~all']]),
		...overrides,
	};
}

describe('matchesDomainSet', () => {
	const set = new Set(['mailinator.com', 'temp-mail.org']);

	test('matches exact domain and subdomains without matching bare TLD or suffix collisions', () => {
		expect(matchesDomainSet('mailinator.com', set)).toBe(true);
		expect(matchesDomainSet('sub.a.mailinator.com', set)).toBe(true);
		expect(matchesDomainSet('MAILINATOR.COM.', set)).toBe(true);
		expect(matchesDomainSet('notmailinator.com', set)).toBe(false);
		expect(matchesDomainSet('com', set)).toBe(false);
	});
});

describe('isDefinitiveSmtpRecipientRejection', () => {
	test('distinguishes recipient failures from sender policy and temporary failures', () => {
		expect(isDefinitiveSmtpRecipientRejection(550, '550 5.1.1 user unknown')).toBe(true);
		expect(isDefinitiveSmtpRecipientRejection(550, '5.1.1 user unknown')).toBe(true);
		expect(isDefinitiveSmtpRecipientRejection(550, '550 user unknown')).toBe(true);
		expect(isDefinitiveSmtpRecipientRejection(550, '550 5.1.10 recipient not found')).toBe(true);
		expect(isDefinitiveSmtpRecipientRejection(550, '550 5.1.8 sender address rejected')).toBe(false);
		expect(isDefinitiveSmtpRecipientRejection(550, '550 5.7.1 sender policy rejected')).toBe(false);
		expect(isDefinitiveSmtpRecipientRejection(550, '550 relaying denied')).toBe(false);
		expect(isDefinitiveSmtpRecipientRejection(452, '452 temporary local problem')).toBe(false);
	});

	test('does not classify sender rejection text or IP address octets as recipient absence', () => {
		expect(isDefinitiveSmtpRecipientRejection(550, 'Access denied for client 10.5.1.3')).toBe(false);
		expect(isDefinitiveSmtpRecipientRejection(550, 'recipient rejected: sender blocked')).toBe(false);
		expect(isDefinitiveSmtpRecipientRejection(550, 'Sender domain does not exist')).toBe(false);
		expect(isDefinitiveSmtpRecipientRejection(550, 'Sender mailbox unavailable')).toBe(false);
		expect(isDefinitiveSmtpRecipientRejection(550, 'MAIL FROM user unknown')).toBe(false);
		expect(isDefinitiveSmtpRecipientRejection(550, '550 MAIL FROM:<sender@example.jp>: user unknown')).toBe(false);
		expect(isDefinitiveSmtpRecipientRejection(550, '550 recipient not found')).toBe(true);
		expect(isDefinitiveSmtpRecipientRejection(550, '550 user unknown: sender@example.jp')).toBe(true);
		expect(isDefinitiveSmtpRecipientRejection(550, '550 <sender@example.jp>: user unknown')).toBe(true);
		expect(isDefinitiveSmtpRecipientRejection(550, '550 Sender <sender@example.jp>: User unknown')).toBe(false);
		expect(isDefinitiveSmtpRecipientRejection(550, '550 mailbox unavailable: sender blocked')).toBe(false);
		expect(isDefinitiveSmtpRecipientRejection(550, '550 user unknown: user@sender.example.jp')).toBe(true);
		expect(isDefinitiveSmtpRecipientRejection(550, '550 user unknown: @sender.example.jp')).toBe(true);
	});
});

describe('smtpBannerInconclusiveCause', () => {
	test('treats only a connection-time 421 banner as transport failure', () => {
		expect(smtpBannerInconclusiveCause(421)).toBe('transport');
		expect(smtpBannerInconclusiveCause(451)).toBe('response');
		expect(smtpBannerInconclusiveCause(554)).toBe('response');
	});
});

describe('ActiveEmailValidator', () => {
	test('accepts valid email with routable MX', async () => {
		const dns = createMockDns({
			resolveMx: vi.fn().mockResolvedValue([{ exchange: 'aspmx.l.google.com', priority: 1 }]),
			resolve4: vi.fn().mockResolvedValue(['142.250.102.26']),
		});
		const validator = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: [],
		});

		const res = await validator.validate('alice+tag@misskey.vip');
		expect(res.valid).toBe(true);
		expect(res.reason).toBeNull();
		expect(res.checks.syntax).toBe(true);
		expect(res.checks.mxResolved).toBe(true);
		expect(res.checks.mxIpValid).toBe(true);
	});

	test('rejects malformed, control-char, trailing-dot, and reserved domains', async () => {
		const validator = new ActiveEmailValidator({
			dnsClient: createMockDns(),
			remoteDisposableListUrls: [],
		});

		const invalidEmails = [
			'',
			'user@localhost',
			'user@example.com',
			'user@foo.invalid',
			'user@foo.onion',
			'user@127.0.0.1',
			'user@[127.0.0.1]',
			'user@misskey.vip.',
			'user..name@misskey.vip',
			'.user@misskey.vip',
			'user\r\n@misskey.vip',
			'user\u200b@misskey.vip',
			' user@misskey.vip',
		];

		for (const email of invalidEmails) {
			const res = await validator.validate(email);
			expect(res.valid, `expected ${JSON.stringify(email)} to be rejected`).toBe(false);
			expect(res.reason).toBe('format');
		}
	});

	test('rejects disposable domains and their subdomains', async () => {
		const validator = new ActiveEmailValidator({
			dnsClient: createMockDns(),
			remoteDisposableListUrls: [],
		});

		const exact = await validator.validate('spam@mailinator.com');
		expect(exact.valid).toBe(false);
		expect(exact.reason).toBe('disposable');

		const sub = await validator.validate('spam@a.b.guerrillamail.com');
		expect(sub.valid).toBe(false);
		expect(sub.reason).toBe('disposable');
	});

	test('loads remote disposable list and respects allowlist', async () => {
		const fetchText = vi.fn().mockResolvedValue('# comment\nfresh-throwaway.xyz\nallowed-custom.jp\n');
		const validator = new ActiveEmailValidator({
			dnsClient: createMockDns(),
			remoteDisposableListUrls: ['https://example.invalid/list.conf'],
			fetchText,
			allowlistDomains: ['allowed-custom.jp'],
		});

		const blocked = await validator.validate('a@sub.fresh-throwaway.xyz');
		expect(blocked.valid).toBe(false);
		expect(blocked.reason).toBe('disposable');

		const allowed = await validator.validate('a@allowed-custom.jp');
		expect(allowed.valid).toBe(true);
		expect(fetchText).toHaveBeenCalledTimes(1);
	});

	test('backs off after remote list fetch failure without reporting a false success time', async () => {
		const fetchText = vi.fn().mockRejectedValue(new Error('network down'));
		const validator = new ActiveEmailValidator({
			dnsClient: createMockDns(),
			remoteDisposableListUrls: ['https://example.invalid/list.conf'],
			fetchText,
		});

		await validator.validate('alice@example.jp');
		await validator.validate('bob@example.jp');

		expect(fetchText).toHaveBeenCalledTimes(1);
		expect(validator.getStatus().remoteDisposableList.lastFetchedAt).toBeNull();
		expect(validator.getStatus().remoteDisposableList.entries).toBe(0);
	});

	test('rejects Null MX (RFC 7505)', async () => {
		const dns = createMockDns({
			resolveMx: vi.fn().mockResolvedValue([{ exchange: '', priority: 0 }]),
		});
		const validator = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: [],
		});

		const res = await validator.validate('alice@nullmx.jp');
		expect(res.valid).toBe(false);
		expect(res.reason).toBe('mx');
	});

	test('rejects MX pointing only to private or loopback IPs', async () => {
		const dns = createMockDns({
			resolveMx: vi.fn().mockResolvedValue([{ exchange: 'mx.fake-domain.jp', priority: 10 }]),
			resolve4: vi.fn().mockResolvedValue(['127.0.0.1', '10.0.0.5']),
			resolve6: vi.fn().mockResolvedValue(['::1', '::ffff:192.168.1.1']),
		});
		const validator = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: [],
		});

		const res = await validator.validate('alice@fake-domain.jp');
		expect(res.valid).toBe(false);
		expect(res.reason).toBe('mx');
		expect(res.checks.mxIpValid).toBe(false);
	});

	test('rejects custom domain backed by a disposable provider MX host', async () => {
		const dns = createMockDns({
			resolveMx: vi.fn().mockResolvedValue([{ exchange: 'mx.mail.tm', priority: 10 }]),
			resolve4: vi.fn().mockResolvedValue(['1.1.1.1']),
		});

		const validator = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: [],
		});

		const res = await validator.validate('user@random-rotated-domain.xyz');
		expect(res.valid).toBe(false);
		expect(res.reason).toBe('disposable');
		expect(res.checks.disposableMx).toBe(true);
	});

	test('domain allowlist rescues shared disposable MX false positives', async () => {
		const dns = createMockDns({
			resolveMx: vi.fn().mockResolvedValue([{ exchange: 'mx.mail.tm', priority: 10 }]),
			resolve4: vi.fn().mockResolvedValue(['1.1.1.1']),
		});
		const validator = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: [],
			allowlistDomains: ['random-rotated-domain.xyz'],
		});

		const res = await validator.validate('user@random-rotated-domain.xyz');
		expect(res.valid).toBe(true);
		expect(res.checks.disposableMx).toBe(false);
	});

	test('rejects domain whose MX host matches runtime bannedHosts', async () => {
		const dns = createMockDns({
			resolveMx: vi.fn().mockResolvedValue([{ exchange: 'mx1.evil-mail.net', priority: 10 }]),
			resolve4: vi.fn().mockResolvedValue(['1.1.1.1']),
		});
		const validator = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: [],
		});

		const res = await validator.validate('user@custom-front.jp', ['evil-mail.net']);
		expect(res.valid).toBe(false);
		expect(res.reason).toBe('mx');
		expect(res.checks.bannedMx).toBe(true);
	});

	test('allows privacy relays by default and blocks when blockPrivacyRelays is true', async () => {
		const dns = createMockDns({
			resolveMx: vi.fn().mockResolvedValue([{ exchange: 'mx1.simplelogin.co', priority: 10 }]),
			resolve4: vi.fn().mockResolvedValue(['1.1.1.1']),
		});

		const permissive = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: [],
			blockPrivacyRelays: false,
		});
		expect((await permissive.validate('alias@simplelogin.com')).valid).toBe(true);

		const strict = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: [],
			blockPrivacyRelays: true,
		});
		const blocked = await strict.validate('alias@simplelogin.com');
		expect(blocked.valid).toBe(false);
		expect(blocked.reason).toBe('disposable');
	});

	test('handles SMTP probe rejection vs fail-open inconclusive', async () => {
		const dns = createMockDns({
			resolveMx: vi.fn().mockResolvedValue([{ exchange: 'mx.example.jp', priority: 10 }]),
			resolve4: vi.fn().mockResolvedValue(['1.1.1.1']),
		});

		const rejectedValidator = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: [],
			enableSmtpProbe: true,
			smtpProbe: vi.fn().mockResolvedValue({ status: 'rejected', detail: '550 User unknown' }),
		});
		const r1 = await rejectedValidator.validate('nobody@example.jp');
		expect(r1.valid).toBe(false);
		expect(r1.reason).toBe('smtp');

		const greylistedValidator = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: [],
			enableSmtpProbe: true,
			smtpFailClosed: false,
			smtpProbe: vi.fn().mockResolvedValue({ status: 'inconclusive', detail: '450 Greylisted' }),
		});
		const r2 = await greylistedValidator.validate('someone@example.jp');
		expect(r2.valid).toBe(true);
	});

	test('tries lower-priority MX hosts when the first SMTP probe is inconclusive', async () => {
		const dns = createMockDns({
			resolveMx: vi.fn().mockResolvedValue([
				{ exchange: 'mx1.example.jp', priority: 10 },
				{ exchange: 'mx2.example.jp', priority: 20 },
			]),
			resolve4: vi.fn().mockResolvedValue(['1.1.1.1']),
		});
		const smtpProbe = vi.fn()
			.mockResolvedValueOnce({ status: 'inconclusive', detail: 'mx1 unreachable', inconclusiveCause: 'transport' })
			.mockResolvedValueOnce({ status: 'valid', catchAll: false });
		const validator = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: [],
			enableSmtpProbe: true,
			smtpFailClosed: true,
			smtpProbe,
		});

		const res = await validator.validate('someone@example.jp');
		expect(res.valid).toBe(true);
		expect(res.checks.smtpInconclusive).not.toBe(true);
		expect(smtpProbe).toHaveBeenCalledTimes(2);
		expect(smtpProbe.mock.calls[0][0]).toBe('mx1.example.jp');
		expect(smtpProbe.mock.calls[1][0]).toBe('mx2.example.jp');
	});

	test('does not fall back to another MX after an SMTP response-level inconclusive result', async () => {
		const dns = createMockDns({
			resolveMx: vi.fn().mockResolvedValue([
				{ exchange: 'mx1.example.jp', priority: 10 },
				{ exchange: 'mx2.example.jp', priority: 20 },
			]),
			resolve4: vi.fn().mockResolvedValue(['1.1.1.1']),
		});
		const smtpProbe = vi.fn()
			.mockResolvedValueOnce({ status: 'inconclusive', detail: '451 greylisted', inconclusiveCause: 'response' })
			.mockResolvedValueOnce({ status: 'valid', catchAll: true });
		const validator = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: [],
			enableSmtpProbe: true,
			smtpFailClosed: false,
			rejectCatchAll: true,
			smtpProbe,
		});

		const res = await validator.validate('someone@example.jp');
		expect(res.valid).toBe(true);
		expect(res.checks.smtpInconclusive).toBe(true);
		expect(res.checks.smtpCatchAll).not.toBe(true);
		expect(smtpProbe).toHaveBeenCalledTimes(1);
	});

	test('reports privacy relay and role account evidence without rejecting them', async () => {
		const dns = createMockDns({
			resolveMx: vi.fn().mockResolvedValue([{ exchange: 'mx1.simplelogin.co', priority: 10 }]),
			resolve4: vi.fn().mockResolvedValue(['1.1.1.1']),
		});
		const validator = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: [],
		});

		const res = await validator.validate('support@simplelogin.com');
		expect(res.valid).toBe(true);
		expect(res.checks.privacyRelay).toBe(true);
		expect(res.checks.roleAccount).toBe(true);
	});

	test('runtime allowlist can rescue a disposable-domain false positive', async () => {
		const validator = new ActiveEmailValidator({
			dnsClient: createMockDns(),
			remoteDisposableListUrls: [],
		});

		const res = await validator.validate('alice@mailinator.com', [], {
			allowlistDomains: ['mailinator.com'],
		});
		expect(res.valid).toBe(true);
		expect(res.checks.disposableDomain).toBe(false);
	});

	test('returns DNS failure as evidence instead of a hard MX failure', async () => {
		const err = new Error('temporary resolver failure') as NodeJS.ErrnoException;
		err.code = 'ETIMEOUT';
		const dns = createMockDns({
			resolveMx: vi.fn().mockRejectedValue(err),
		});
		const validator = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: [],
		});

		const res = await validator.validate('alice@dns-failure.jp');
		expect(res.valid).toBe(true);
		expect(res.checks.dnsFailure).toBe(true);
		expect(res.checks.mxResolved).toBe(false);
	});

	test('treats MX host address lookup timeout as DNS failure evidence', async () => {
		const timeoutError = new Error('temporary resolver failure') as NodeJS.ErrnoException;
		timeoutError.code = 'ETIMEOUT';
		const noDataError = new Error('no ipv6 data') as NodeJS.ErrnoException;
		noDataError.code = 'ENODATA';
		const dns = createMockDns({
			resolveMx: vi.fn().mockResolvedValue([{ exchange: 'mx.timeout.jp', priority: 10 }]),
			resolve4: vi.fn().mockRejectedValue(timeoutError),
			resolve6: vi.fn().mockRejectedValue(noDataError),
		});
		const validator = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: [],
		});

		const res = await validator.validate('alice@timeout-mx.jp');
		expect(res.valid).toBe(true);
		expect(res.checks.dnsFailure).toBe(true);
		expect(res.checks.mxResolved).toBe(true);
		expect(res.checks.mxIpValid).toBe(false);
	});

	test('keeps MX host DNS failure evidence when another address family resolves', async () => {
		const timeoutError = new Error('temporary resolver failure') as NodeJS.ErrnoException;
		timeoutError.code = 'ETIMEOUT';
		const dns = createMockDns({
			resolveMx: vi.fn().mockResolvedValue([{ exchange: 'mx.partial-timeout.jp', priority: 10 }]),
			resolve4: vi.fn().mockRejectedValue(timeoutError),
			resolve6: vi.fn().mockResolvedValue(['2606:4700:4700::1111']),
		});
		const validator = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: [],
		});

		const res = await validator.validate('alice@partial-timeout.jp');
		expect(res.valid).toBe(true);
		expect(res.checks.mxIpValid).toBe(true);
		expect(res.checks.dnsFailure).toBe(true);
	});

	test('still enforces required SPF/DMARC when only MX address resolution partially fails', async () => {
		const timeoutError = new Error('temporary resolver failure') as NodeJS.ErrnoException;
		timeoutError.code = 'ETIMEOUT';
		const noDataError = new Error('no txt data') as NodeJS.ErrnoException;
		noDataError.code = 'ENODATA';
		const dns = createMockDns({
			resolveMx: vi.fn().mockResolvedValue([{ exchange: 'mx.auth-required.jp', priority: 10 }]),
			resolve4: vi.fn().mockRejectedValue(timeoutError),
			resolve6: vi.fn().mockResolvedValue(['2606:4700:4700::1111']),
			resolveTxt: vi.fn().mockRejectedValue(noDataError),
		});
		const validator = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: [],
			requireSpfOrDmarc: true,
		});

		const res = await validator.validate('alice@auth-required.jp');
		expect(res.valid).toBe(false);
		expect(res.reason).toBe('mx');
		expect(res.detail).toBe('Domain has neither SPF nor DMARC TXT records');
		expect(res.checks.dnsFailure).toBe(true);
	});

	test('recomputes disposable MX classification from the current remote list on cache hits', async () => {
		let listBody = '# empty\n';
		const fetchText = vi.fn().mockImplementation(() => Promise.resolve(listBody));
		const dns = createMockDns({
			resolveMx: vi.fn().mockResolvedValue([{ exchange: 'mx.fresh-throwaway.xyz', priority: 10 }]),
			resolve4: vi.fn().mockResolvedValue(['1.1.1.1']),
		});
		const validator = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: ['https://example.invalid/list.conf'],
			fetchText,
		});

		const first = await validator.validate('a@cached-custom.jp');
		expect(first.valid).toBe(true);

		listBody = 'mx.fresh-throwaway.xyz\n';
		await validator.refreshRemoteDisposableLists(true);

		const second = await validator.validate('b@cached-custom.jp');
		expect(second.valid).toBe(false);
		expect(second.reason).toBe('disposable');
		expect(second.checks.disposableMx).toBe(true);
		expect(dns.resolveMx).toHaveBeenCalledTimes(1);
	});

	test('does not treat unqueried SPF/DMARC state as confirmed absence after MX failure', async () => {
		const timeoutError = new Error('temporary resolver failure') as NodeJS.ErrnoException;
		timeoutError.code = 'ETIMEOUT';
		const dns = createMockDns({
			resolveMx: vi.fn().mockRejectedValue(timeoutError),
		});
		const validator = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: [],
			requireSpfOrDmarc: true,
		});

		const res = await validator.validate('alice@mx-timeout-auth-required.jp');
		expect(res.valid).toBe(true);
		expect(res.checks.dnsFailure).toBe(true);
		expect(res.checks.hasSpf).toBeUndefined();
		expect(res.checks.hasDmarc).toBeUndefined();
	});

	test('treats required SPF/DMARC lookup timeout as DNS failure evidence', async () => {
		const timeoutError = new Error('temporary resolver failure') as NodeJS.ErrnoException;
		timeoutError.code = 'ETIMEOUT';
		const dns = createMockDns({
			resolveTxt: vi.fn().mockRejectedValue(timeoutError),
		});
		const validator = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: [],
			requireSpfOrDmarc: true,
		});

		const res = await validator.validate('alice@txt-timeout.jp');
		expect(res.valid).toBe(true);
		expect(res.checks.dnsFailure).toBe(true);
	});

	test('treats implicit MX address lookup timeout as DNS failure evidence', async () => {
		const timeoutError = new Error('temporary resolver failure') as NodeJS.ErrnoException;
		timeoutError.code = 'ETIMEOUT';
		const noMxError = new Error('no mx data') as NodeJS.ErrnoException;
		noMxError.code = 'ENODATA';
		const dns = createMockDns({
			resolveMx: vi.fn().mockRejectedValue(noMxError),
			resolve4: vi.fn().mockRejectedValue(timeoutError),
			resolve6: vi.fn().mockResolvedValue([]),
		});
		const validator = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: [],
			allowImplicitMx: true,
		});

		const res = await validator.validate('alice@implicit-timeout.jp');
		expect(res.valid).toBe(true);
		expect(res.checks.dnsFailure).toBe(true);
	});

	test('caches DNS lookup results per domain', async () => {
		const dns = createMockDns({
			resolveMx: vi.fn().mockResolvedValue([{ exchange: 'mx.cached.jp', priority: 10 }]),
			resolve4: vi.fn().mockResolvedValue(['1.1.1.1']),
		});
		const validator = new ActiveEmailValidator({
			dnsClient: dns,
			remoteDisposableListUrls: [],
		});

		await validator.validate('a@cached.jp');
		await validator.validate('b@cached.jp');
		expect(dns.resolveMx).toHaveBeenCalledTimes(1);
	});
});
