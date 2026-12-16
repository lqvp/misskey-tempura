/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const emailValidationActions = ['allow', 'logOnly', 'requireApproval', 'block'] as const;
export type EmailValidationAction = typeof emailValidationActions[number];

export const emailValidationRiskReasons = [
	'privacyRelay',
	'roleAccount',
	'dnsFailure',
	'smtpCatchAll',
	'smtpInconclusive',
] as const;
export type EmailValidationRiskReason = typeof emailValidationRiskReasons[number];

export type EmailValidationPolicyConfig = {
	privacyRelayAction: EmailValidationAction;
	roleAccountAction: EmailValidationAction;
	dnsFailureAction: EmailValidationAction;
	smtpCatchAllAction: EmailValidationAction;
	smtpInconclusiveAction: EmailValidationAction;
};

export type EmailValidationEvidence = {
	privacyRelay: boolean;
	roleAccount: boolean;
	dnsFailure: boolean;
	smtpCatchAll: boolean;
	smtpInconclusive: boolean;
};

export type EmailValidationPolicyResult = {
	decision: EmailValidationAction;
	reasons: EmailValidationRiskReason[];
};

const ACTION_SEVERITY: Record<EmailValidationAction, number> = {
	allow: 0,
	logOnly: 1,
	requireApproval: 2,
	block: 3,
};

export function pickStricterEmailValidationAction(a: EmailValidationAction, b: EmailValidationAction): EmailValidationAction {
	return ACTION_SEVERITY[a] >= ACTION_SEVERITY[b] ? a : b;
}

export function evaluateEmailValidationPolicy(
	evidence: EmailValidationEvidence,
	config: EmailValidationPolicyConfig,
): EmailValidationPolicyResult {
	let decision: EmailValidationAction = 'allow';
	const reasons: EmailValidationRiskReason[] = [];

	const applyRule = (action: EmailValidationAction, reason: EmailValidationRiskReason): void => {
		if (action === 'allow') return;
		if (!reasons.includes(reason)) reasons.push(reason);
		decision = pickStricterEmailValidationAction(decision, action);
	};

	if (evidence.privacyRelay) applyRule(config.privacyRelayAction, 'privacyRelay');
	if (evidence.roleAccount) applyRule(config.roleAccountAction, 'roleAccount');
	if (evidence.dnsFailure) applyRule(config.dnsFailureAction, 'dnsFailure');
	if (evidence.smtpCatchAll) applyRule(config.smtpCatchAllAction, 'smtpCatchAll');
	if (evidence.smtpInconclusive) applyRule(config.smtpInconclusiveAction, 'smtpInconclusive');

	return { decision, reasons };
}
