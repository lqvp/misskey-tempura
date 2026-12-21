/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { SignupIpRestrictionService } from '@/core/SignupIpRestrictionService.js';
import { signupIpActions, signupIpInviteBypassTargets, signupIpReasons } from '@/misc/signup-ip-policy.js';

export const meta = {
	tags: ['admin'],

	requireCredential: true,
	requireAdmin: true,
	kind: 'read:admin:meta',

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			normalizedIp: { type: 'string', optional: false, nullable: true },
			decision: { type: 'string', optional: false, nullable: false, enum: [...signupIpActions] },
			reasons: {
				type: 'array',
				optional: false, nullable: false,
				items: { type: 'string', enum: [...signupIpReasons] },
			},
			inviteBypassed: { type: 'boolean', optional: false, nullable: false },
			allowlisted: { type: 'boolean', optional: false, nullable: false },
			intel: {
				type: 'object',
				optional: false, nullable: false,
				properties: {
					country: { type: 'string', optional: false, nullable: true },
					asn: { type: 'number', optional: false, nullable: true },
					asnOrg: { type: 'string', optional: false, nullable: true },
					tor: { type: 'boolean', optional: false, nullable: false },
					spamhausDrop: { type: 'boolean', optional: false, nullable: false },
					datacenter: { type: 'boolean', optional: false, nullable: false },
					vpn: { type: 'boolean', optional: false, nullable: false },
					icloudPrivateRelay: { type: 'boolean', optional: false, nullable: false },
				},
			},
			sources: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'object',
					optional: false, nullable: false,
					properties: {
						name: { type: 'string', optional: false, nullable: false, enum: ['country', 'asn', 'tor', 'spamhausDropV4', 'spamhausDropV6', 'spamhausAsnDrop', 'datacenter', 'datacenterV6', 'vpn', 'vpnV6', 'icloudPrivateRelay'] },
						loaded: { type: 'boolean', optional: false, nullable: false },
						version: { type: 'string', optional: false, nullable: true },
						updatedAt: { type: 'string', optional: false, nullable: true },
						entries: { type: 'number', optional: false, nullable: true },
					},
				},
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		ip: { type: 'string', minLength: 1, maxLength: 128 },
		inviteKind: { type: 'string', nullable: true, enum: [...signupIpInviteBypassTargets, null] },
		countryOverride: { type: 'string', nullable: true, minLength: 2, maxLength: 2 },
	},
	required: ['ip'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private signupIpRestrictionService: SignupIpRestrictionService,
	) {
		super(meta, paramDef, async (ps) => {
			const { intel, evaluation, sources } = await this.signupIpRestrictionService.dryRun(
				ps.ip.trim(),
				ps.inviteKind ?? null,
				ps.countryOverride ?? null,
			);
			return {
				normalizedIp: evaluation.normalizedIp,
				decision: evaluation.decision,
				reasons: evaluation.reasons,
				inviteBypassed: evaluation.inviteBypassed,
				allowlisted: evaluation.allowlisted,
				intel,
				sources,
			};
		});
	}
}
