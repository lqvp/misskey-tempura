/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import { EmailService } from '@/core/email/EmailService.js';
import { RoleService } from '@/core/RoleService.js';
import { bindThis } from '@/decorators.js';
import { escapeHtml } from '@/misc/escape-html.js';
import type { UserProfilesRepository } from '@/models/_.js';
import type { SignupIpReason } from '@/misc/signup-ip-policy.js';
import type { EmailValidationRiskReason } from '@/misc/email-validation-policy.js';

export type SignupApprovalNetworkRestriction = {
	reasons: SignupIpReason[];
	country: string | null;
	asn: number | null;
	asnOrg: string | null;
};

@Injectable()
export class SignupNotificationService {
	constructor(
		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		private emailService: EmailService,
		private roleService: RoleService,
	) {
	}

	@bindThis
	public async sendApprovalPendingNotifications(params: {
		username: string;
		reason: string | null | undefined;
		emailAddress?: string;
		useHtmlLineBreak?: boolean;
		networkRestriction?: SignupApprovalNetworkRestriction;
		emailValidationReasons?: EmailValidationRiskReason[];
	}): Promise<void> {
		if (params.emailAddress) {
			const html = params.useHtmlLineBreak === false
				? 'Your account is now pending approval. You will get notified when you have been accepted.'
				: 'Your account is now pending approval.<br>You will get notified when you have been accepted.';
			this.emailService.sendEmail(params.emailAddress, 'Approval pending',
				html,
				'Your account is now pending approval. You will get notified when you have been accepted.');
		}

		const administrators = await this.roleService.getAdministrators();
		const network = params.networkRestriction;
		const networkText = network == null || network.reasons.length === 0
			? ''
			: `\n\nThis signup was sent to approval by signup IP restriction. Reasons: ${network.reasons.join(', ')}. Country: ${network.country ?? 'unknown'}. ASN: ${network.asn != null ? `AS${network.asn}` : 'unknown'}${network.asnOrg ? ` (${network.asnOrg})` : ''}.`;
		const networkHtml = network == null || network.reasons.length === 0
			? ''
			: `<br><br>This signup was sent to approval by signup IP restriction.<br>Reasons: ${escapeHtml(network.reasons.join(', '))}<br>Country: ${escapeHtml(network.country ?? 'unknown')}<br>ASN: ${escapeHtml(network.asn != null ? `AS${network.asn}` : 'unknown')}${network.asnOrg ? ` (${escapeHtml(network.asnOrg)})` : ''}`;
		const emailValidationReasons = params.emailValidationReasons ?? [];
		const emailValidationText = emailValidationReasons.length === 0
			? ''
			: `\n\nThis signup was sent to approval by active email validation. Reasons: ${emailValidationReasons.join(', ')}.`;
		const emailValidationHtml = emailValidationReasons.length === 0
			? ''
			: `<br><br>This signup was sent to approval by active email validation.<br>Reasons: ${escapeHtml(emailValidationReasons.join(', '))}`;

		for (const administrator of administrators) {
			const profile = await this.userProfilesRepository.findOneBy({ userId: administrator.id });

			if (profile?.email) {
				this.emailService.sendEmail(profile.email, 'New user awaiting approval',
					`A new user called ${escapeHtml(params.username)} is awaiting approval with the following reason: "${escapeHtml(params.reason ?? '')}"${networkHtml}${emailValidationHtml}`,
					`A new user called ${params.username} is awaiting approval with the following reason: "${params.reason ?? ''}"${networkText}${emailValidationText}`);
			}
		}
	}
}
