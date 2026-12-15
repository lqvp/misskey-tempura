/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { i18n } from '@/i18n.js';

export function signupIpReasonLabel(reason: string): string {
	const signupLabels: Record<string, string> = i18n.ts._signupIpRestriction._reasons;
	const loginLabels: Record<string, string> = i18n.ts._loginRisk._reasons;
	return signupLabels[reason] ?? loginLabels[reason] ?? reason;
}

export function signupIpReasonLabels(reasons: string[]): string {
	return reasons.map(signupIpReasonLabel).join(', ');
}

export function signupIpActionLabel(action: string): string {
	const labels: Record<string, string> = {
		allow: i18n.ts._signupIpRestriction.actionAllow,
		logOnly: i18n.ts._signupIpRestriction.actionLogOnly,
		requireApproval: i18n.ts._signupIpRestriction.actionRequireApproval,
		block: i18n.ts._signupIpRestriction.actionBlock,
	};
	return labels[action] ?? action;
}
