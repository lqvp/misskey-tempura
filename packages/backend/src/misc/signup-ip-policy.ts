/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ipaddr from 'ipaddr.js';
import type { IpIntel } from '@/core/IpIntelligenceService.js';
import type { IpRangeSet } from '@/misc/ip-range-set.js';
import { isPrivateOrLoopbackIp, normalizeIp } from '@/misc/ip-prefix.js';

export const signupIpActions = ['allow', 'logOnly', 'requireApproval', 'block'] as const;
export type SignupIpAction = typeof signupIpActions[number];

export const signupIpCountryModes = ['disabled', 'allowlist', 'denylist'] as const;
export type SignupIpCountryMode = typeof signupIpCountryModes[number];

export const signupIpInviteBypassModes = ['none', 'bypassGeoAndVpn', 'bypassAll'] as const;
export type SignupIpInviteBypassMode = typeof signupIpInviteBypassModes[number];

export const signupIpInviteBypassTargets = ['ticket', 'fixedInviteCode', 'signupPassphrase'] as const;
export type SignupIpInviteBypassTarget = typeof signupIpInviteBypassTargets[number];

export const signupIpDataFailureModes = ['open', 'closed'] as const;
export type SignupIpDataFailureMode = typeof signupIpDataFailureModes[number];

export const signupIpReasons = [
	'countryNotAllowed',
	'countryDenied',
	'countryUnknown',
	'countryDataUnavailable',
	'dataUnavailable',
	'tor',
	'spamhausDrop',
	'vpn',
	'datacenter',
	'icloudPrivateRelay',
	'untrustedIp',
] as const;
export type SignupIpReason = typeof signupIpReasons[number];

export type SignupIpSourceAvailability = {
	country: boolean;
	asn: boolean;
	tor: boolean;
	spamhaus: boolean;
	vpn: boolean;
	datacenter: boolean;
	icloudPrivateRelay: boolean;
};

export type SignupIpPolicyConfig = {
	enabled: boolean;
	countryMode: SignupIpCountryMode;
	countries: readonly string[];
	countryAction: SignupIpAction;
	unknownCountryAction: SignupIpAction;
	untrustedIpAction: SignupIpAction;
	dataFailureMode: SignupIpDataFailureMode;
	torAction: SignupIpAction;
	spamhausDropAction: SignupIpAction;
	vpnAction: SignupIpAction;
	datacenterAction: SignupIpAction;
	icloudRelayAction: SignupIpAction;
	inviteBypassMode: SignupIpInviteBypassMode;
	inviteBypassTargets: readonly SignupIpInviteBypassTarget[];
	allowlistAsns: readonly number[];
};

export type SignupIpEvaluationContext = {
	ip: string;
	inviteKind: SignupIpInviteBypassTarget | null;
	allowlistRangeSet: IpRangeSet | null;
	sourceAvailability?: SignupIpSourceAvailability;
};

export type SignupIpEvaluationResult = {
	decision: SignupIpAction;
	reasons: SignupIpReason[];
	normalizedIp: string | null;
	country: string | null;
	asn: number | null;
	asnOrg: string | null;
	inviteBypassed: boolean;
	allowlisted: boolean;
};

const ACTION_SEVERITY: Record<SignupIpAction, number> = {
	allow: 0,
	logOnly: 1,
	requireApproval: 2,
	block: 3,
};

const COUNTRY_CODE_RE = /^[A-Z]{2}$/;

const DEFAULT_SOURCE_AVAILABILITY: SignupIpSourceAvailability = {
	country: true,
	asn: true,
	tor: true,
	spamhaus: true,
	vpn: true,
	datacenter: true,
	icloudPrivateRelay: true,
};

export function isValidCountryCode(code: string): boolean {
	return COUNTRY_CODE_RE.test(code);
}

export function isValidCidrOrIp(input: string): boolean {
	const trimmed = input.trim();
	if (trimmed === '') return false;
	const slash = trimmed.indexOf('/');
	if (slash < 0) {
		return normalizeIp(trimmed) != null;
	}
	try {
		const [addr, prefix] = ipaddr.parseCIDR(trimmed);
		const maxPrefix = addr.kind() === 'ipv4' ? 32 : 128;
		if (!Number.isInteger(prefix) || prefix < 0 || prefix > maxPrefix) return false;
		// IPv4-mapped IPv6 CIDR は利用側で IPv4 プレフィックスへ換算するため、
		// /96 未満では実効プレフィックスを作れない
		if (addr.kind() === 'ipv6' && (addr as ipaddr.IPv6).isIPv4MappedAddress() && prefix < 96) return false;
		return true;
	} catch {
		return false;
	}
}

export function pickStricterSignupIpAction(a: SignupIpAction, b: SignupIpAction): SignupIpAction {
	return ACTION_SEVERITY[a] >= ACTION_SEVERITY[b] ? a : b;
}

function buildEvaluationResult(
	decision: SignupIpAction,
	reasons: SignupIpReason[],
	normalizedIp: string | null,
	intel: IpIntel,
	overrides: Partial<Pick<SignupIpEvaluationResult, 'inviteBypassed' | 'allowlisted'>> = {},
): SignupIpEvaluationResult {
	return {
		decision,
		reasons,
		normalizedIp,
		country: intel.country,
		asn: intel.asn,
		asnOrg: intel.asnOrg,
		inviteBypassed: overrides.inviteBypassed ?? false,
		allowlisted: overrides.allowlisted ?? false,
	};
}

export function evaluateSignupIpPolicy(
	intel: IpIntel,
	policy: SignupIpPolicyConfig,
	ctx: SignupIpEvaluationContext,
): SignupIpEvaluationResult {
	const normalizedIp = normalizeIp(ctx.ip);

	if (!policy.enabled) {
		return buildEvaluationResult('allow', [], normalizedIp, intel);
	}

	// 1. 管理者定義 CIDR 許可リスト
	if (normalizedIp != null && ctx.allowlistRangeSet != null && ctx.allowlistRangeSet.has(normalizedIp)) {
		return buildEvaluationResult('allow', [], normalizedIp, intel, { allowlisted: true });
	}

	// 2. 管理者定義 ASN 許可リスト
	if (intel.asn != null && policy.allowlistAsns.includes(intel.asn)) {
		return buildEvaluationResult('allow', [], normalizedIp, intel, { allowlisted: true });
	}

	const canBypassByTarget = ctx.inviteKind != null && policy.inviteBypassTargets.includes(ctx.inviteKind);

	// 3. 招待コード等による全バイパス
	if (canBypassByTarget && policy.inviteBypassMode === 'bypassAll') {
		return buildEvaluationResult('allow', [], normalizedIp, intel, { inviteBypassed: true });
	}

	// trustProxy 未設定等でプライベート/不正 IP が渡された場合は設定された untrustedIpAction に従う。
	// 明示的な CIDR/ASN 許可と bypassAll だけはこの判定より先に適用する
	if (normalizedIp == null || isPrivateOrLoopbackIp(normalizedIp)) {
		return buildEvaluationResult(policy.untrustedIpAction, ['untrustedIp'], normalizedIp, intel);
	}

	const canBypassGeoAndVpnWithInvite = canBypassByTarget && policy.inviteBypassMode === 'bypassGeoAndVpn';
	const sources = ctx.sourceAvailability ?? DEFAULT_SOURCE_AVAILABILITY;
	let decision: SignupIpAction = 'allow';
	const reasons: SignupIpReason[] = [];
	let wasInviteBypassed = false;

	const pushReason = (reason: SignupIpReason): void => {
		if (!reasons.includes(reason)) reasons.push(reason);
	};

	const applyRule = (action: SignupIpAction, reason: SignupIpReason, canBypassWithInvite: boolean): void => {
		if (action === 'allow') return;
		if (canBypassWithInvite && canBypassGeoAndVpnWithInvite) {
			wasInviteBypassed = true;
			return;
		}
		pushReason(reason);
		decision = pickStricterSignupIpAction(decision, action);
	};

	// 4. 国制限評価
	if (policy.countryMode !== 'disabled') {
		const countrySet = new Set(policy.countries.map(c => c.toUpperCase()));
		const country = intel.country?.toUpperCase();
		if (country == null) {
			if (!sources.country) {
				// fail-open では国データ未ロード時の国制限自体を適用しない。
				// unknownCountryAction はデータが読めた上で国が不明なケースにだけ使う。
				if (policy.dataFailureMode === 'closed') {
					applyRule('block', 'countryDataUnavailable', true);
				}
			} else {
				applyRule(policy.unknownCountryAction, 'countryUnknown', true);
			}
		} else {
			const isListed = countrySet.has(country);
			const reason = policy.countryMode === 'allowlist'
				? (isListed ? null : 'countryNotAllowed')
				: (isListed ? 'countryDenied' : null);
			if (reason != null) applyRule(policy.countryAction, reason, true);
		}
	}

	// 5. データ未ロード時のフェイルクローズ評価
	if (policy.dataFailureMode === 'closed') {
		const missingHighRisk = (policy.torAction !== 'allow' && !sources.tor)
			|| (policy.spamhausDropAction !== 'allow' && !sources.spamhaus);
		const missingSoftRisk = (policy.vpnAction !== 'allow' && !sources.vpn)
			|| (policy.datacenterAction !== 'allow' && !sources.datacenter);
		const missingIcloudRelay = policy.icloudRelayAction !== 'allow' && !sources.icloudPrivateRelay;
		if (missingHighRisk || missingIcloudRelay) {
			applyRule('block', 'dataUnavailable', false);
		} else if (missingSoftRisk) {
			applyRule('block', 'dataUnavailable', true);
		}
	}

	// 6-7. ネットワーク評価。Tor / Spamhaus DROP / iCloud Private Relay は bypassGeoAndVpn でもバイパスしない。
	// iCloud Private Relay は VPN / Datacenter より優先分類して誤検知を防ぐ。
	const networkRules = [
		{ detected: intel.tor, action: policy.torAction, reason: 'tor', canBypassWithInvite: false },
		{ detected: intel.spamhausDrop, action: policy.spamhausDropAction, reason: 'spamhausDrop', canBypassWithInvite: false },
		{ detected: intel.icloudPrivateRelay, action: policy.icloudRelayAction, reason: 'icloudPrivateRelay', canBypassWithInvite: false },
		{ detected: !intel.icloudPrivateRelay && intel.vpn, action: policy.vpnAction, reason: 'vpn', canBypassWithInvite: true },
		{ detected: !intel.icloudPrivateRelay && intel.datacenter, action: policy.datacenterAction, reason: 'datacenter', canBypassWithInvite: true },
	] as const;
	for (const rule of networkRules) {
		if (rule.detected) applyRule(rule.action, rule.reason, rule.canBypassWithInvite);
	}

	return buildEvaluationResult(decision, reasons, normalizedIp, intel, { inviteBypassed: wasInviteBypassed });
}
