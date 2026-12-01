/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import bcrypt from 'bcryptjs';
import { Inject, Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import type { MiMeta, UserProfilesRepository, UsersRepository } from '@/models/_.js';
import { DI } from '@/di-symbols.js';
import { MetaService, MetaUpdateConflictError } from '@/core/MetaService.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { UserAuthService } from '@/core/UserAuthService.js';

export const meta = {
	tags: ['admin'],

	secure: true,
	requireCredential: true,
	requireAdmin: true,
	kind: 'write:admin:transfer-root',
	prohibitMoved: true,
	limit: {
		duration: 1000 * 60 * 60,
		max: 10,
	},

	errors: {
		accessDenied: {
			message: 'Only the root user can transfer root privileges.',
			code: 'ACCESS_DENIED',
			id: 'fc7ff294-da16-41e5-bcc7-4ebfe7255ad9',
		},
		noSuchUser: {
			message: 'No such user.',
			code: 'NO_SUCH_USER',
			id: '8762664e-e828-471b-a362-dae26d4f536e',
		},
		invalidTargetUser: {
			message: 'Root privileges can only be transferred to an active local user.',
			code: 'INVALID_TARGET_USER',
			id: '5bd637a1-ac58-4ec5-9f2b-250199b8965c',
		},
		authenticationFailed: {
			message: 'Authentication failed.',
			code: 'AUTHENTICATION_FAILED',
			id: 'c081cd40-eac2-464a-8d7d-97fde2a1d5d9',
			kind: 'permission',
		},
		incorrectPassword: {
			message: 'Incorrect password.',
			code: 'INCORRECT_PASSWORD',
			id: 'c88634d4-8781-445c-a4c7-dd5ddfc6bc27',
		},
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			rootUserId: {
				type: 'string',
				optional: false, nullable: false,
				format: 'misskey:id',
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		userId: { type: 'string', format: 'misskey:id' },
		password: { type: 'string' },
		token: { type: 'string', nullable: true },
	},
	required: ['userId', 'password'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.meta)
		private serverSettings: MiMeta,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		private userAuthService: UserAuthService,
		private metaService: MetaService,
		private moderationLogService: ModerationLogService,
	) {
		super(meta, paramDef, async (ps, me) => {
			if (this.serverSettings.rootUserId !== me.id) {
				throw new ApiError(meta.errors.accessDenied);
			}

			const profile = await this.userProfilesRepository.findOneByOrFail({ userId: me.id });

			const passwordMatched = await bcrypt.compare(ps.password, profile.password!);
			if (!passwordMatched) {
				throw new ApiError(meta.errors.incorrectPassword);
			}

			const user = await this.usersRepository.findOneBy({ id: ps.userId });
			if (user == null) {
				throw new ApiError(meta.errors.noSuchUser);
			}

			if (user.host != null || user.isSuspended || user.isDeleted || !user.approved || user.username.includes('.') || user.movedToUri != null) {
				throw new ApiError(meta.errors.invalidTargetUser);
			}

			if (profile.twoFactorEnabled) {
				if (ps.token == null) {
					throw new ApiError(meta.errors.authenticationFailed);
				}

				try {
					await this.userAuthService.twoFactorAuthenticate(profile, ps.token);
				} catch (_) {
					throw new ApiError(meta.errors.authenticationFailed);
				}
			}

			if (this.serverSettings.rootUserId !== user.id) {
				const beforeRootUserId = this.serverSettings.rootUserId;
				try {
					await this.metaService.update({ rootUserId: user.id }, { rootUserId: me.id });
				} catch (err) {
					if (err instanceof MetaUpdateConflictError) {
						throw new ApiError(meta.errors.accessDenied);
					}
					throw err;
				}

				// metaUpdated の配信を待たずに、このプロセスでは直後の権限判定へ反映する
				this.serverSettings.rootUserId = user.id;

				this.moderationLogService.log(me, 'updateServerSettings', {
					before: { rootUserId: beforeRootUserId },
					after: { rootUserId: user.id },
				});
			}

			return {
				rootUserId: user.id,
			};
		});
	}
}
