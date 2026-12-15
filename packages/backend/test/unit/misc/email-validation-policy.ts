/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { evaluateEmailValidationPolicy, type EmailValidationPolicyConfig, type EmailValidationEvidence } from '@/misc/email-validation-policy.js';

const baseConfig: EmailValidationPolicyConfig = {
	privacyRelayAction: 'allow',
	roleAccountAction: 'logOnly',
	dnsFailureAction: 'requireApproval',
	smtpCatchAllAction: 'requireApproval',
	smtpInconclusiveAction: 'allow',
};

const cleanEvidence: EmailValidationEvidence = {
	privacyRelay: false,
	roleAccount: false,
	dnsFailure: false,
	smtpCatchAll: false,
	smtpInconclusive: false,
};

describe('evaluateEmailValidationPolicy', () => {
	test('allows clean evidence', () => {
		expect(evaluateEmailValidationPolicy(cleanEvidence, baseConfig)).toEqual({
			decision: 'allow',
			reasons: [],
		});
	});

	test('uses the strictest matching action and keeps reasons', () => {
		const result = evaluateEmailValidationPolicy({
			...cleanEvidence,
			roleAccount: true,
			dnsFailure: true,
		}, baseConfig);

		expect(result.decision).toBe('requireApproval');
		expect(result.reasons).toEqual(['roleAccount', 'dnsFailure']);
	});

	test('can block privacy relays explicitly', () => {
		const result = evaluateEmailValidationPolicy({
			...cleanEvidence,
			privacyRelay: true,
		}, {
			...baseConfig,
			privacyRelayAction: 'block',
		});

		expect(result.decision).toBe('block');
		expect(result.reasons).toEqual(['privacyRelay']);
	});
});
