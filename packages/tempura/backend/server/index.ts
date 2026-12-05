/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { LoginChallengeService } from './api/LoginChallengeService.js';
import { SignupInvitationService } from '../features/security-signup/signup/SignupInvitationService.js';
import { SignupNotificationService } from '../features/security-signup/signup/SignupNotificationService.js';
import { SignupSlotService } from '../features/security-signup/signup/SignupSlotService.js';
import { SignupUsecaseService } from '../features/security-signup/signup/SignupUsecaseService.js';

export const tempuraServerProviders = [
	LoginChallengeService,
	SignupInvitationService,
	SignupNotificationService,
	SignupSlotService,
	SignupUsecaseService,
];

export {
	LoginChallengeService,
	SignupInvitationService,
	SignupNotificationService,
	SignupSlotService,
	SignupUsecaseService,
};
