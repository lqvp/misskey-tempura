/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { MiRegistrationTicket } from '@/models/RegistrationTicket.js';
import type { MiLocalUser } from '@/models/User.js';
import type { Packed } from '@/misc/json-schema.js';
import type { IncomingHttpHeaders } from 'node:http';
import type { StaticSignupCodeKind } from '@/misc/normalize-signup-passphrase.js';

export type SignupAccess =
	| { type: 'none' }
	| { type: 'static'; codeKind: StaticSignupCodeKind }
	| { type: 'ticket'; ticket: MiRegistrationTicket };

export type SignupFlowInput = {
	username: string;
	password: string;
	host?: string;
	invitationCode?: string;
	emailAddress?: string;
	reason?: string;
	ip?: string;
	headers?: IncomingHttpHeaders;
};

export type SignupPendingContext = {
	ip?: string;
	headers?: IncomingHttpHeaders;
};

export type SignupRoute = 'emailVerificationPending' | 'approvalPending' | 'immediate';

export type SignupImmediateBody = Packed<'MeDetailed'> & { token: string };

export type SignupFlowResult =
	| { type: 'emailVerificationPending' }
	| { type: 'approvalPending' }
	| { type: 'immediate'; body: SignupImmediateBody }
	| { type: 'rejected'; statusCode: number };

export type SignupPendingCompletionResult =
	| { type: 'approvalPending' }
	| { type: 'approved'; account: MiLocalUser };
