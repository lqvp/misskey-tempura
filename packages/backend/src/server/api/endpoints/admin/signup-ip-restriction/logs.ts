/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { SignupIpLogsRepository, UsersRepository } from '@/models/_.js';
import type { MiSignupIpLog } from '@/models/SignupIpLog.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { signupIpReasons } from '@/misc/signup-ip-policy.js';
import { RoleService } from '@/core/RoleService.js';
import { ApiError } from '../../../error.js';

export const meta = {
	tags: ['admin'],

	requireCredential: true,
	requireModerator: true,
	kind: 'read:admin:show-user',

	res: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'object',
			optional: false, nullable: false,
			properties: {
				id: { type: 'string', format: 'misskey:id', optional: false, nullable: false },
				createdAt: { type: 'string', format: 'date-time', optional: false, nullable: false },
				ip: { type: 'string', optional: false, nullable: true },
				country: { type: 'string', optional: false, nullable: true },
				asn: { type: 'number', optional: false, nullable: true },
				reasons: {
					type: 'array',
					optional: false, nullable: false,
					items: { type: 'string', enum: [...signupIpReasons] },
				},
				decision: { type: 'string', optional: false, nullable: false, enum: ['logOnly', 'requireApproval', 'block'] },
				inviteBypassed: { type: 'boolean', optional: false, nullable: false },
				userId: { type: 'string', format: 'misskey:id', optional: false, nullable: true },
			},
		},
	},

	errors: {
		userIdRequired: {
			message: 'A userId is required to view signup network information.',
			code: 'USER_ID_REQUIRED',
			id: 'd819ff8b-b6c3-4349-9b62-25351bf4786d',
		},

		cannotShowAdministrator: {
			message: 'Only administrators can see signup network information of administrators.',
			code: 'CANNOT_SHOW_ADMINISTRATOR',
			id: 'aa3cfb14-fc85-47b4-801e-e15f9a9da078',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
		untilId: { type: 'string', format: 'misskey:id' },
		decision: { type: 'string', enum: ['logOnly', 'requireApproval', 'block'] },
		country: { type: 'string', minLength: 2, maxLength: 2 },
		userId: { type: 'string', format: 'misskey:id' },
	},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.signupIpLogsRepository)
		private signupIpLogsRepository: SignupIpLogsRepository,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		private roleService: RoleService,
	) {
		super(meta, paramDef, async (ps, me, token) => {
			const requesterIsAdministrator = await this.roleService.isAdministrator(me);
			if (!requesterIsAdministrator) {
				if (ps.userId == null) {
					throw new ApiError(meta.errors.userIdRequired);
				}

				const target = await this.usersRepository.findOneBy({ id: ps.userId });
				if (target != null && !await this.roleService.canOperateOnModerationTarget(me, target, 'inspectUser')) {
					throw new ApiError(meta.errors.cannotShowAdministrator);
				}
			}

			const canViewIp = requesterIsAdministrator
				&& (token == null || token.permission.includes('read:admin:user-ips'));

			const withoutHiddenAdministratorLogs = async (logs: MiSignupIpLog[]): Promise<MiSignupIpLog[]> => {
				if (canViewIp) return logs;
				const userIds = [...new Set(logs.map(log => log.userId).filter((userId): userId is string => userId != null))];
				const hiddenUserIds = new Set<string>();
				await Promise.all(userIds.map(async userId => {
					const target = await this.usersRepository.findOneBy({ id: userId });
					if (target == null || await this.roleService.isAdministrator(target)) {
						hiddenUserIds.add(userId);
					}
				}));
				return logs.filter(log => log.userId == null || !hiddenUserIds.has(log.userId));
			};

			const visibleLogs: MiSignupIpLog[] = [];
			let untilId = ps.untilId;
			while (visibleLogs.length < ps.limit) {
				const query = this.signupIpLogsRepository.createQueryBuilder('log')
					.orderBy('log.id', 'DESC')
					.take(ps.limit);

				if (untilId) {
					query.andWhere('log.id < :untilId', { untilId });
				}
				if (ps.decision) {
					query.andWhere('log.decision = :decision', { decision: ps.decision });
				}
				if (ps.country) {
					query.andWhere('log.country = :country', { country: ps.country.toUpperCase() });
				}
				if (ps.userId) {
					query.andWhere('log.userId = :userId', { userId: ps.userId });
				}

				const batch = await query.getMany();
				if (batch.length === 0) break;
				visibleLogs.push(...await withoutHiddenAdministratorLogs(batch));
				if (batch.length < ps.limit) break;
				untilId = batch.at(-1)?.id;
				if (untilId == null) break;
			}

			return visibleLogs.slice(0, ps.limit).map(log => ({
				id: log.id,
				createdAt: log.createdAt.toISOString(),
				ip: canViewIp ? log.ip : null,
				country: log.country,
				asn: log.asn,
				reasons: log.reasons,
				decision: log.decision,
				inviteBypassed: log.inviteBypassed,
				userId: log.userId,
			}));
		});
	}
}
