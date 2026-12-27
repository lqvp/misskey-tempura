/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { EmailService } from '@/core/email/EmailService.js';

export const meta = {
	tags: ['admin'],

	requireCredential: true,
	requireAdmin: true,
	kind: 'read:admin:meta',

	limit: {
		duration: 1000 * 60,
		max: 30,
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			available: { type: 'boolean', optional: false, nullable: false },
			decision: { type: 'string', enum: ['allow', 'logOnly', 'requireApproval', 'block'], optional: false, nullable: false },
			reason: { type: 'string', optional: false, nullable: true },
			riskReasons: {
				type: 'array',
				optional: false, nullable: false,
				items: { type: 'string', optional: false, nullable: false },
			},
			detail: { type: 'string', optional: false, nullable: true },
			normalizedDomain: { type: 'string', optional: false, nullable: true },
			mxHosts: {
				type: 'array',
				optional: false, nullable: false,
				items: { type: 'string', optional: false, nullable: false },
			},
			checks: {
				type: 'object',
				optional: false, nullable: false,
				properties: {
					syntax: { type: 'boolean', optional: false, nullable: false },
					disposableDomain: { type: 'boolean', optional: false, nullable: false },
					disposableMx: { type: 'boolean', optional: false, nullable: false },
					privacyRelay: { type: 'boolean', optional: false, nullable: false },
					roleAccount: { type: 'boolean', optional: false, nullable: false },
					bannedMx: { type: 'boolean', optional: false, nullable: false },
					mxResolved: { type: 'boolean', optional: false, nullable: false },
					mxIpValid: { type: 'boolean', optional: false, nullable: false },
					dnsFailure: { type: 'boolean', optional: false, nullable: false },
					hasSpf: { type: 'boolean', optional: true, nullable: false },
					hasDmarc: { type: 'boolean', optional: true, nullable: false },
					smtpDeliverable: { type: 'boolean', optional: true, nullable: false },
					smtpCatchAll: { type: 'boolean', optional: true, nullable: false },
					smtpInconclusive: { type: 'boolean', optional: true, nullable: false },
				},
			},
			source: { type: 'string', enum: ['none', 'local', 'verifymail', 'truemail'], optional: false, nullable: false },
			validatorStatus: {
				type: 'object',
				optional: false, nullable: false,
				properties: {
					remoteDisposableList: {
						type: 'object',
						optional: false, nullable: false,
						properties: {
							urls: {
								type: 'array',
								optional: false, nullable: false,
								items: { type: 'string', optional: false, nullable: false },
							},
							entries: { type: 'integer', optional: false, nullable: false },
							lastFetchedAt: { type: 'string', optional: false, nullable: true },
							refreshing: { type: 'boolean', optional: false, nullable: false },
						},
					},
					dnsCache: {
						type: 'object',
						optional: false, nullable: false,
						properties: {
							entries: { type: 'integer', optional: false, nullable: false },
							maxEntries: { type: 'integer', optional: false, nullable: false },
						},
					},
				},
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		emailAddress: { type: 'string', minLength: 1, maxLength: 254 },
	},
	required: ['emailAddress'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private emailService: EmailService,
	) {
		super(meta, paramDef, async (ps) => {
			const evaluation = await this.emailService.validateEmailDetailed(ps.emailAddress, { includeUsedCheck: false });
			return {
				...evaluation,
				checks: evaluation.checks ?? {
					syntax: false,
					disposableDomain: false,
					disposableMx: false,
					privacyRelay: false,
					roleAccount: false,
					bannedMx: false,
					mxResolved: false,
					mxIpValid: false,
					dnsFailure: false,
				},
				validatorStatus: this.emailService.getEmailValidationStatus(),
			};
		});
	}
}
