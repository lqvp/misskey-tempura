/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { In, IsNull } from 'typeorm';
import { Inject, Injectable } from '@nestjs/common';
import type { MiMeta, UsersRepository } from '@/models/_.js';
import type { MiUser } from '@/models/User.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { RemoteUserResolveService } from '@/core/RemoteUserResolveService.js';
import { CacheService } from '@/core/CacheService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { DI } from '@/di-symbols.js';
import PerUserPvChart from '@/core/chart/charts/per-user-pv.js';
import { RoleService } from '@/core/RoleService.js';
import { ApiError } from '../../error.js';
import { ApiLoggerService } from '../../ApiLoggerService.js';
import type { FindOptionsWhere } from 'typeorm';

export const meta = {
	tags: ['users'],

	requireCredential: false,

	description: 'Show the properties of a user.',

	res: {
		optional: false, nullable: false,
		oneOf: [
			{
				type: 'object',
				ref: 'UserDetailed',
			},
			{
				type: 'array',
				items: {
					type: 'object',
					ref: 'UserDetailed',
				},
			},
		],
	},

	errors: {
		failedToResolveRemoteUser: {
			message: 'Failed to resolve remote user.',
			code: 'FAILED_TO_RESOLVE_REMOTE_USER',
			id: 'ef7b9be4-9cba-4e6f-ab41-90ed171c7d3c',
			kind: 'server',
		},

		noSuchUser: {
			message: 'No such user.',
			code: 'NO_SUCH_USER',
			id: '4362f8dc-731f-4ad8-a694-be5a88922a24',
			httpStatusCode: 404,
		},

		userSuspended: {
			message: 'User is suspended.',
			code: 'USER_SUSPENDED',
			id: 'c1e1b0d6-2b7c-4c1d-9f1d-2d3d6e8d7e7f',
			httpStatusCode: 403,
		},

		instanceBlockedByUser: {
			message: 'This instance is blocked by you.',
			code: 'INSTANCE_BLOCKED_BY_USER',
			id: '917d8b38-51fa-4f69-ae66-6a74f1eb685e',
			httpStatusCode: 403,
		},

		tooManyUserIds: {
			message: 'Too many userIds.',
			code: 'TOO_MANY_USER_IDS',
			id: '3c2b5348-2d79-4fc9-b7fa-0ea4d3325ab3',
		},
	},
} as const;

const MAX_USER_IDS = 100;

export const paramDef = {
	allOf: [
		{
			anyOf: [
				{
					type: 'object',
					properties: {
						userId: { type: 'string', format: 'misskey:id' },
					},
					required: ['userId'],
				},
				{
					type: 'object',
					properties: {
						userIds: { type: 'array', uniqueItems: true, maxItems: MAX_USER_IDS, items: {
							type: 'string', format: 'misskey:id',
						} },
					},
					required: ['userIds'],
				},
				{
					type: 'object',
					properties: {
						username: { type: 'string' },
					},
					required: ['username'],
				},
			],
		},
		{
			type: 'object',
			properties: {
				host: {
					type: 'string',
					nullable: true,
					description: 'The local host is represented with `null`.',
				},
			},
		},
	],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.meta)
		private serverSettings: MiMeta,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		private userEntityService: UserEntityService,
		private remoteUserResolveService: RemoteUserResolveService,
		private cacheService: CacheService,
		private utilityService: UtilityService,
		private roleService: RoleService,
		private perUserPvChart: PerUserPvChart,
		private apiLoggerService: ApiLoggerService,
	) {
		super(meta, paramDef, async (ps, me, _1, _2, _3, ip) => {
			// 匿名のみ拒否する(かつてログイン時も拒否してしまっていたためコメントアウトされていた)
			if (this.serverSettings.ugcVisibilityForVisitor === 'none' && me == null) {
				throw new ApiError(meta.errors.noSuchUser);
			}
			if (me == null && !this.serverSettings.allowAnonymousUserShow) {
				if ('userIds' in ps) return [];
				throw new ApiError(meta.errors.noSuchUser);
			}

			let user;
			const blockedInstances = me == null
				? new Set<string>()
				: new Set((await this.cacheService.userProfileCache.fetch(me.id)).blockedInstances ?? []);

			// 通報処理では凍結済みユーザーの確認も要るため、サブモデレーターにも凍結済みユーザーを見せる
			const canSeeSuspended = await this.roleService.isSubModeratorOrAbove(me);
			if ('username' in ps) {
				ps.username = ps.username.trim();
			}

			if ('userIds' in ps) {
				if (ps.userIds.length === 0) {
					return [];
				}

				// userId などと同時に指定されると userIds の maxItems を検証せずにスキーマを通過するため、ここでも確認する
				if (ps.userIds.length > MAX_USER_IDS) {
					throw new ApiError(meta.errors.tooManyUserIds);
				}

				const users = await this.usersRepository.findBy(canSeeSuspended ? {
					id: In(ps.userIds),
				} : {
					id: In(ps.userIds),
					isDeleted: false,
					isSuspended: false,
					...(this.serverSettings.ugcVisibilityForVisitor === 'local' && me == null ? { host: IsNull() } : {}),
				});

				// リクエストされた通りに並べ替え
				// 順番は保持されるけど数は減ってる可能性がある
				const userMap = new Map(users.map(u => [u.id, u]));
				const _users: MiUser[] = [];
				for (const id of ps.userIds) {
					const user = userMap.get(id);
					if (user != null) _users.push(user);
				}

				const visibleUsers = _users.filter(u => u.host == null || !blockedInstances.has(u.host));
				const _userMap = await this.userEntityService.packMany(visibleUsers, me, { schema: 'UserDetailed' })
					.then(users => new Map(users.map(u => [u.id, u])));
				return visibleUsers.map(u => _userMap.get(u.id)!);
			} else {
				// Lookup user
				if (typeof ps.host === 'string' && 'username' in ps) {
					if (this.serverSettings.ugcVisibilityForVisitor === 'local' && me == null) {
						throw new ApiError(meta.errors.noSuchUser);
					}

					const normalizedHost = this.utilityService.toPuny(ps.host.trim().toLowerCase().replace(/\.$/, ''));
					if (blockedInstances.has(normalizedHost)) {
						throw new ApiError(meta.errors.instanceBlockedByUser);
					}

					user = await this.remoteUserResolveService.resolveUser(ps.username, ps.host).catch(err => {
						this.apiLoggerService.logger.warn(`failed to resolve remote user: ${err}`);
						throw new ApiError(meta.errors.failedToResolveRemoteUser);
					});
				} else {
					const q: FindOptionsWhere<MiUser> = 'userId' in ps
						? { id: ps.userId }
						: { usernameLower: ps.username!.toLowerCase(), host: IsNull() };

					user = await this.usersRepository.findOneBy(q);
				}

				if (user == null) {
					throw new ApiError(meta.errors.noSuchUser);
				}

				if (user.host != null && blockedInstances.has(user.host)) {
					throw new ApiError(meta.errors.instanceBlockedByUser);
				}

				if (this.serverSettings.ugcVisibilityForVisitor === 'local' && user.host != null && me == null) {
					throw new ApiError(meta.errors.noSuchUser);
				}

				if (!canSeeSuspended) {
					if (user.isDeleted && user.isSuspended) {
						throw new ApiError(meta.errors.noSuchUser);
					}
					if (user.isSuspended) {
						throw new ApiError(meta.errors.userSuspended);
					}
				}

				if (user.host == null) {
					if (me == null && ip != null) {
						this.perUserPvChart.commitByVisitor(user, ip);
					} else if (me && me.id !== user.id) {
						this.perUserPvChart.commitByUser(user, me.id);
					}
				}

				return await this.userEntityService.pack(user, me, {
					schema: 'UserDetailed',
				});
			}
		});
	}
}
