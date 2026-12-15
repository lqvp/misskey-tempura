/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import { describe, expect, test } from 'vitest';
import type { IpIntel } from '@/core/IpIntelligenceService.js';
import { IpRangeSet } from '@/misc/ip-range-set.js';
import {
	evaluateSignupIpPolicy,
	isValidCidrOrIp,
	isValidCountryCode,
	pickStricterSignupIpAction,
	type SignupIpPolicyConfig,
} from '@/misc/signup-ip-policy.js';

function makeIntel(overrides: Partial<IpIntel> = {}): IpIntel {
	return {
		country: 'JP',
		asn: 2497,
		asnOrg: 'IIJ',
		tor: false,
		spamhausDrop: false,
		datacenter: false,
		vpn: false,
		icloudPrivateRelay: false,
		...overrides,
	};
}

function makePolicy(overrides: Partial<SignupIpPolicyConfig> = {}): SignupIpPolicyConfig {
	return {
		enabled: true,
		countryMode: 'disabled',
		countries: [],
		countryAction: 'block',
		unknownCountryAction: 'requireApproval',
		untrustedIpAction: 'logOnly',
		dataFailureMode: 'open',
		torAction: 'block',
		spamhausDropAction: 'block',
		vpnAction: 'requireApproval',
		datacenterAction: 'requireApproval',
		icloudRelayAction: 'allow',
		inviteBypassMode: 'bypassGeoAndVpn',
		inviteBypassTargets: ['ticket'],
		allowlistAsns: [],
		...overrides,
	};
}

describe('signup-ip-policy', () => {
	test('validators accept valid country codes and CIDRs', () => {
		expect(isValidCountryCode('JP')).toBe(true);
		expect(isValidCountryCode('jp')).toBe(false);
		expect(isValidCountryCode('JPN')).toBe(false);
		expect(isValidCidrOrIp('203.0.113.10')).toBe(true);
		expect(isValidCidrOrIp('203.0.113.0/24')).toBe(true);
		expect(isValidCidrOrIp('2001:db8::/32')).toBe(true);
		expect(isValidCidrOrIp('::ffff:198.51.100.0/120')).toBe(true);
		expect(isValidCidrOrIp('::ffff:198.51.100.0/80')).toBe(false);
		expect(isValidCidrOrIp('203.0.113.0/33')).toBe(false);
		expect(isValidCidrOrIp('not-an-ip')).toBe(false);
	});

	test('respects configurable untrustedIpAction on private/loopback/invalid IPs', () => {
		const defaultRes = evaluateSignupIpPolicy(makeIntel({ tor: true }), makePolicy(), {
			ip: '127.0.0.1',
			inviteKind: null,
			allowlistRangeSet: null,
		});
		expect(defaultRes.decision).toBe('logOnly');
		expect(defaultRes.reasons).toEqual(['untrustedIp']);

		const strictRes = evaluateSignupIpPolicy(makeIntel(), makePolicy({ untrustedIpAction: 'requireApproval' }), {
			ip: '192.168.1.10',
			inviteKind: null,
			allowlistRangeSet: null,
		});
		expect(strictRes.decision).toBe('requireApproval');
		expect(strictRes.reasons).toEqual(['untrustedIp']);
	});

	test('allows explicit CIDR and bypassAll exceptions before applying untrustedIpAction', () => {
		const allowlistedRes = evaluateSignupIpPolicy(
			makeIntel(),
			makePolicy({ untrustedIpAction: 'block' }),
			{ ip: '10.0.0.8', inviteKind: null, allowlistRangeSet: IpRangeSet.fromCidrs(['10.0.0.0/8']) },
		);
		expect(allowlistedRes.decision).toBe('allow');
		expect(allowlistedRes.allowlisted).toBe(true);

		const bypassedRes = evaluateSignupIpPolicy(
			makeIntel(),
			makePolicy({ untrustedIpAction: 'block', inviteBypassMode: 'bypassAll', inviteBypassTargets: ['ticket'] }),
			{ ip: '192.168.1.10', inviteKind: 'ticket', allowlistRangeSet: null },
		);
		expect(bypassedRes.decision).toBe('allow');
		expect(bypassedRes.inviteBypassed).toBe(true);

		const partialBypassRes = evaluateSignupIpPolicy(
			makeIntel(),
			makePolicy({ untrustedIpAction: 'block', inviteBypassMode: 'bypassGeoAndVpn', inviteBypassTargets: ['ticket'] }),
			{ ip: '192.168.1.10', inviteKind: 'ticket', allowlistRangeSet: null },
		);
		expect(partialBypassRes.decision).toBe('block');
		expect(partialBypassRes.reasons).toEqual(['untrustedIp']);
	});

	test('enforces country allowlist, denylist, and unknownCountryAction', () => {
		const allowRes = evaluateSignupIpPolicy(
			makeIntel({ country: 'US' }),
			makePolicy({ countryMode: 'allowlist', countries: ['JP'] }),
			{ ip: '198.51.100.1', inviteKind: null, allowlistRangeSet: null },
		);
		expect(allowRes.decision).toBe('block');
		expect(allowRes.reasons).toEqual(['countryNotAllowed']);

		const denyRes = evaluateSignupIpPolicy(
			makeIntel({ country: 'RU' }),
			makePolicy({ countryMode: 'denylist', countries: ['RU'] }),
			{ ip: '198.51.100.1', inviteKind: null, allowlistRangeSet: null },
		);
		expect(denyRes.decision).toBe('block');
		expect(denyRes.reasons).toEqual(['countryDenied']);

		const softDenyRes = evaluateSignupIpPolicy(
			makeIntel({ country: 'RU' }),
			makePolicy({ countryMode: 'denylist', countries: ['RU'], countryAction: 'requireApproval' }),
			{ ip: '198.51.100.1', inviteKind: null, allowlistRangeSet: null },
		);
		expect(softDenyRes.decision).toBe('requireApproval');
		expect(softDenyRes.reasons).toEqual(['countryDenied']);

		const emptyAllowlistRes = evaluateSignupIpPolicy(
			makeIntel({ country: 'JP' }),
			makePolicy({ countryMode: 'allowlist', countries: [], countryAction: 'requireApproval' }),
			{ ip: '198.51.100.1', inviteKind: null, allowlistRangeSet: null },
		);
		expect(emptyAllowlistRes.decision).toBe('requireApproval');
		expect(emptyAllowlistRes.reasons).toEqual(['countryNotAllowed']);

		for (const action of ['allow', 'logOnly', 'requireApproval', 'block'] as const) {
			const unknownRes = evaluateSignupIpPolicy(
				makeIntel({ country: null }),
				makePolicy({ countryMode: 'allowlist', countries: ['JP'], unknownCountryAction: action }),
				{ ip: '198.51.100.1', inviteKind: null, allowlistRangeSet: null },
			);
			expect(unknownRes.decision).toBe(action);
			expect(unknownRes.reasons).toEqual(action === 'allow' ? [] : ['countryUnknown']);
		}
	});

	test('distinguishes countryDataUnavailable and honors dataFailureMode=closed', () => {
		const openRes = evaluateSignupIpPolicy(
			makeIntel({ country: null }),
			makePolicy({ countryMode: 'allowlist', countries: ['JP'], dataFailureMode: 'open', unknownCountryAction: 'requireApproval' }),
			{
				ip: '198.51.100.1',
				inviteKind: null,
				allowlistRangeSet: null,
				sourceAvailability: { country: false, asn: true, tor: true, spamhaus: true, vpn: true, datacenter: true, icloudPrivateRelay: true },
			},
		);
		expect(openRes.decision).toBe('allow');
		expect(openRes.reasons).toEqual([]);

		const closedRes = evaluateSignupIpPolicy(
			makeIntel(),
			makePolicy({ dataFailureMode: 'closed', vpnAction: 'requireApproval' }),
			{
				ip: '198.51.100.1',
				inviteKind: null,
				allowlistRangeSet: null,
				sourceAvailability: { country: true, asn: true, tor: true, spamhaus: true, vpn: false, datacenter: true, icloudPrivateRelay: true },
			},
		);
		expect(closedRes.decision).toBe('block');
		expect(closedRes.reasons).toEqual(['dataUnavailable']);

		const closedCountryRes = evaluateSignupIpPolicy(
			makeIntel({ country: null }),
			makePolicy({ countryMode: 'allowlist', countries: ['JP'], dataFailureMode: 'closed' }),
			{
				ip: '198.51.100.1',
				inviteKind: null,
				allowlistRangeSet: null,
				sourceAvailability: { country: false, asn: true, tor: true, spamhaus: true, vpn: true, datacenter: true, icloudPrivateRelay: true },
			},
		);
		expect(closedCountryRes.decision).toBe('block');
		expect(closedCountryRes.reasons).toEqual(['countryDataUnavailable']);
	});

	test('bypassGeoAndVpn does not bypass missing iCloud data in fail-closed mode', () => {
		const availability = { country: true, asn: true, tor: true, spamhaus: true, vpn: true, datacenter: true, icloudPrivateRelay: false };
		const blockedRes = evaluateSignupIpPolicy(
			makeIntel(),
			makePolicy({ dataFailureMode: 'closed', icloudRelayAction: 'block', inviteBypassMode: 'bypassGeoAndVpn', inviteBypassTargets: ['ticket'] }),
			{ ip: '198.51.100.5', inviteKind: 'ticket', allowlistRangeSet: null, sourceAvailability: availability },
		);
		expect(blockedRes.decision).toBe('block');
		expect(blockedRes.reasons).toEqual(['dataUnavailable']);
		expect(blockedRes.inviteBypassed).toBe(false);

		const vpnMissingRes = evaluateSignupIpPolicy(
			makeIntel(),
			makePolicy({ dataFailureMode: 'closed', vpnAction: 'block', inviteBypassMode: 'bypassGeoAndVpn', inviteBypassTargets: ['ticket'] }),
			{ ip: '198.51.100.5', inviteKind: 'ticket', allowlistRangeSet: null, sourceAvailability: { ...availability, vpn: false, icloudPrivateRelay: true } },
		);
		expect(vpnMissingRes.decision).toBe('allow');
		expect(vpnMissingRes.inviteBypassed).toBe(true);

		const bypassAllRes = evaluateSignupIpPolicy(
			makeIntel(),
			makePolicy({ dataFailureMode: 'closed', icloudRelayAction: 'block', inviteBypassMode: 'bypassAll', inviteBypassTargets: ['ticket'] }),
			{ ip: '198.51.100.5', inviteKind: 'ticket', allowlistRangeSet: null, sourceAvailability: availability },
		);
		expect(bypassAllRes.decision).toBe('allow');
		expect(bypassAllRes.inviteBypassed).toBe(true);
	});

	test('prioritizes iCloud Private Relay over VPN and datacenter flags', () => {
		const res = evaluateSignupIpPolicy(
			makeIntel({ vpn: true, datacenter: true, icloudPrivateRelay: true }),
			makePolicy({ vpnAction: 'block', datacenterAction: 'block', icloudRelayAction: 'logOnly' }),
			{ ip: '198.51.100.5', inviteKind: null, allowlistRangeSet: null },
		);
		expect(res.decision).toBe('logOnly');
		expect(res.reasons).toEqual(['icloudPrivateRelay']);
	});

	test('bypassGeoAndVpn does not bypass an explicit iCloud Private Relay restriction', () => {
		const res = evaluateSignupIpPolicy(
			makeIntel({ icloudPrivateRelay: true }),
			makePolicy({ icloudRelayAction: 'block', inviteBypassMode: 'bypassGeoAndVpn', inviteBypassTargets: ['ticket'] }),
			{ ip: '198.51.100.5', inviteKind: 'ticket', allowlistRangeSet: null },
		);
		expect(res.decision).toBe('block');
		expect(res.reasons).toEqual(['icloudPrivateRelay']);
		expect(res.inviteBypassed).toBe(false);
	});

	test('handles IPv6 VPN and datacenter addresses', () => {
		const res = evaluateSignupIpPolicy(
			makeIntel({ vpn: true, datacenter: true }),
			makePolicy({ vpnAction: 'block', datacenterAction: 'requireApproval' }),
			{ ip: '2001:db8:abcd::1', inviteKind: null, allowlistRangeSet: null },
		);
		expect(res.normalizedIp).toBe('2001:db8:abcd::1');
		expect(res.decision).toBe('block');
		expect(res.reasons).toEqual(['vpn', 'datacenter']);
	});

	test('respects CIDR and ASN allowlists', () => {
		const cidrSet = IpRangeSet.fromCidrs(['198.51.100.0/24']);
		const cidrRes = evaluateSignupIpPolicy(
			makeIntel({ tor: true, vpn: true }),
			makePolicy(),
			{ ip: '198.51.100.42', inviteKind: null, allowlistRangeSet: cidrSet },
		);
		expect(cidrRes.decision).toBe('allow');
		expect(cidrRes.allowlisted).toBe(true);

		const asnRes = evaluateSignupIpPolicy(
			makeIntel({ asn: 2500, datacenter: true }),
			makePolicy({ allowlistAsns: [2500] }),
			{ ip: '203.0.113.10', inviteKind: null, allowlistRangeSet: null },
		);
		expect(asnRes.decision).toBe('allow');
		expect(asnRes.allowlisted).toBe(true);
	});

	test('applies invite bypass only to configured inviteBypassTargets', () => {
		const basePolicy = makePolicy({
			countryMode: 'allowlist',
			countries: ['JP'],
			inviteBypassMode: 'bypassGeoAndVpn',
			inviteBypassTargets: ['ticket'],
		});

		const ticketRes = evaluateSignupIpPolicy(
			makeIntel({ country: 'US', vpn: true }),
			basePolicy,
			{ ip: '198.51.100.1', inviteKind: 'ticket', allowlistRangeSet: null },
		);
		expect(ticketRes.decision).toBe('allow');
		expect(ticketRes.inviteBypassed).toBe(true);

		const noBypassableRuleRes = evaluateSignupIpPolicy(
			makeIntel({ country: 'JP' }),
			basePolicy,
			{ ip: '198.51.100.1', inviteKind: 'ticket', allowlistRangeSet: null },
		);
		expect(noBypassableRuleRes.decision).toBe('allow');
		expect(noBypassableRuleRes.inviteBypassed).toBe(false);

		const fixedRes = evaluateSignupIpPolicy(
			makeIntel({ country: 'US', vpn: true }),
			basePolicy,
			{ ip: '198.51.100.1', inviteKind: 'fixedInviteCode', allowlistRangeSet: null },
		);
		expect(fixedRes.decision).toBe('block');
		expect(fixedRes.inviteBypassed).toBe(false);

		const passphraseBlockedRes = evaluateSignupIpPolicy(
			makeIntel({ country: 'US', vpn: true }),
			basePolicy,
			{ ip: '198.51.100.1', inviteKind: 'signupPassphrase', allowlistRangeSet: null },
		);
		expect(passphraseBlockedRes.decision).toBe('block');
		expect(passphraseBlockedRes.inviteBypassed).toBe(false);

		const passphraseAllowedRes = evaluateSignupIpPolicy(
			makeIntel({ country: 'US', vpn: true }),
			{ ...basePolicy, inviteBypassTargets: ['ticket', 'signupPassphrase'] },
			{ ip: '198.51.100.1', inviteKind: 'signupPassphrase', allowlistRangeSet: null },
		);
		expect(passphraseAllowedRes.decision).toBe('allow');
		expect(passphraseAllowedRes.inviteBypassed).toBe(true);
	});

	test('bypassGeoAndVpn keeps Tor/Spamhaus blocked while bypassAll bypasses them', () => {
		const torBlocked = evaluateSignupIpPolicy(
			makeIntel({ country: 'US', tor: true }),
			makePolicy({ countryMode: 'allowlist', countries: ['JP'], inviteBypassMode: 'bypassGeoAndVpn', inviteBypassTargets: ['ticket'] }),
			{ ip: '198.51.100.1', inviteKind: 'ticket', allowlistRangeSet: null },
		);
		expect(torBlocked.decision).toBe('block');
		expect(torBlocked.reasons).toEqual(['tor']);

		const torBypassed = evaluateSignupIpPolicy(
			makeIntel({ country: 'US', tor: true }),
			makePolicy({ countryMode: 'allowlist', countries: ['JP'], inviteBypassMode: 'bypassAll', inviteBypassTargets: ['ticket'] }),
			{ ip: '198.51.100.1', inviteKind: 'ticket', allowlistRangeSet: null },
		);
		expect(torBypassed.decision).toBe('allow');
		expect(torBypassed.inviteBypassed).toBe(true);
	});

	test('picks strictest action across multiple signals', () => {
		expect(pickStricterSignupIpAction('logOnly', 'requireApproval')).toBe('requireApproval');
		expect(pickStricterSignupIpAction('block', 'requireApproval')).toBe('block');

		const res = evaluateSignupIpPolicy(
			makeIntel({ vpn: true, tor: true }),
			makePolicy({ vpnAction: 'requireApproval', torAction: 'block' }),
			{ ip: '203.0.113.9', inviteKind: null, allowlistRangeSet: null },
		);
		expect(res.decision).toBe('block');
		expect(res.reasons).toEqual(['tor', 'vpn']);
	});
});
