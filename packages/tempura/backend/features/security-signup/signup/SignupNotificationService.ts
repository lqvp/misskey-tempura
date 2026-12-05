/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import { EmailService } from '@/core/EmailService.js';
import { RoleService } from '@/core/RoleService.js';
import { bindThis } from '@/decorators.js';
import { escapeHtml } from '@/misc/escape-html.js';
import type { UserProfilesRepository } from '@/models/_.js';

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

		for (const administrator of administrators) {
			const profile = await this.userProfilesRepository.findOneBy({ userId: administrator.id });

			if (profile?.email) {
				this.emailService.sendEmail(profile.email, 'New user awaiting approval',
					`A new user called ${escapeHtml(params.username)} is awaiting approval with the following reason: "${escapeHtml(params.reason ?? '')}"`,
					`A new user called ${params.username} is awaiting approval with the following reason: "${params.reason ?? ''}"`);
			}
		}
	}
}
