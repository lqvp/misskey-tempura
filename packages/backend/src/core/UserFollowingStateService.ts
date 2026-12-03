/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { Brackets, DataSource, In, IsNull } from 'typeorm';
import { MiUser } from '@/models/User.js';
import { MiFollowing } from '@/models/Following.js';
import { IdService } from '@/core/IdService.js';
import { isDuplicateKeyValueError } from '@/misc/is-duplicate-key-value-error.js';
import { DI } from '@/di-symbols.js';
import type { FollowingsRepository, FollowRequestsRepository, MiFollowRequest, UsersRepository } from '@/models/_.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { bindThis } from '@/decorators.js';
import { CacheService } from '@/core/CacheService.js';
import type { FollowUserShape } from '@/core/UserFollowingTypes.js';
import Logger from '../logger.js';

const logger = new Logger('following/create');

export type CreateFollowingResult = 'inserted' | 'already-followed' | 'self';

@Injectable()
export class UserFollowingStateService {
	constructor(
		@Inject(DI.db)
		private db: DataSource,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.followingsRepository)
		private followingsRepository: FollowingsRepository,

		@Inject(DI.followRequestsRepository)
		private followRequestsRepository: FollowRequestsRepository,

		private userEntityService: UserEntityService,
		private idService: IdService,
		private cacheService: CacheService,
	) {
	}

	/**
	 * フォロー行を作成し、フォローキャッシュと保留中リクエストの状態を同期する。
	 * 通知や配送などの外部副作用は呼び出し側が行う。
	 */
	@bindThis
	public async createFollowing(
		followee: FollowUserShape,
		follower: FollowUserShape,
		withReplies?: boolean,
		requestId: string | null = null,
	): Promise<CreateFollowingResult> {
		if (follower.id === followee.id) return 'self';

		let alreadyFollowed = false as boolean;

		await this.followingsRepository.insert({
			id: this.idService.gen(),
			followerId: follower.id,
			followeeId: followee.id,
			withReplies: withReplies,
			requestId,

			// 非正規化
			followerHost: follower.host,
			followerInbox: this.userEntityService.isRemoteUser(follower) ? follower.inbox : null,
			followerSharedInbox: this.userEntityService.isRemoteUser(follower) ? follower.sharedInbox : null,
			followeeHost: followee.host,
			followeeInbox: this.userEntityService.isRemoteUser(followee) ? followee.inbox : null,
			followeeSharedInbox: this.userEntityService.isRemoteUser(followee) ? followee.sharedInbox : null,
		}).catch(err => {
			if (isDuplicateKeyValueError(err) && this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee)) {
				logger.info(`Insert duplicated ignore. ${follower.id} => ${followee.id}`);
				alreadyFollowed = true;
			} else {
				throw err;
			}
		});

		this.cacheService.userFollowingsCache.refresh(follower.id);

		const requestExist = await this.followRequestsRepository.exists({
			where: {
				followeeId: followee.id,
				followerId: follower.id,
			},
		});

		if (requestExist) {
			await this.followRequestsRepository.delete({
				followeeId: followee.id,
				followerId: follower.id,
			});
		}

		return alreadyFollowed ? 'already-followed' : 'inserted';
	}

	@bindThis
	public async incrementFollowCounts(followerId: MiUser['id'], followeeId: MiUser['id']): Promise<void> {
		await Promise.all([
			this.usersRepository.increment({ id: followerId }, 'followingCount', 1),
			this.usersRepository.increment({ id: followeeId }, 'followersCount', 1),
		]);
	}

	@bindThis
	public async createFollowRequest(
		follower: FollowUserShape,
		followee: FollowUserShape,
		requestId?: string,
		withReplies?: boolean,
	): Promise<MiFollowRequest> {
		// Remove old follow requests before creating a new one.
		await this.followRequestsRepository.delete({
			followeeId: followee.id,
			followerId: follower.id,
		});

		return await this.followRequestsRepository.insertOne({
			id: this.idService.gen(),
			followerId: follower.id,
			followeeId: followee.id,
			requestId,
			withReplies,

			// 非正規化
			followerHost: follower.host,
			followerInbox: this.userEntityService.isRemoteUser(follower) ? follower.inbox : undefined,
			followerSharedInbox: this.userEntityService.isRemoteUser(follower) ? follower.sharedInbox : undefined,
			followeeHost: followee.host,
			followeeInbox: this.userEntityService.isRemoteUser(followee) ? followee.inbox : undefined,
			followeeSharedInbox: this.userEntityService.isRemoteUser(followee) ? followee.sharedInbox : undefined,
		});
	}

	@bindThis
	public async findFollowRequest(followeeId: MiUser['id'], followerId: MiUser['id']): Promise<MiFollowRequest | null> {
		return await this.followRequestsRepository.findOneBy({
			followeeId,
			followerId,
		});
	}

	@bindThis
	public async findFollowRequestsForFollowee(followeeId: MiUser['id']): Promise<MiFollowRequest[]> {
		return await this.followRequestsRepository.find({
			select: { followerId: true, follower: true },
			where: { followeeId },
			relations: { follower: true },
		});
	}

	@bindThis
	public async deleteFollowRequestByPair(followeeId: MiUser['id'], followerId: MiUser['id']): Promise<void> {
		await this.followRequestsRepository.delete({
			followeeId,
			followerId,
		});
	}

	@bindThis
	public async deleteFollowRequestById(requestId: MiFollowRequest['id']): Promise<void> {
		await this.followRequestsRepository.delete(requestId);
	}

	@bindThis
	public async findFollowingWithUsers(followeeId: MiUser['id'], followerId: MiUser['id']): Promise<MiFollowing | null> {
		return await this.followingsRepository.findOne({
			relations: {
				follower: true,
				followee: true,
			},
			where: {
				followerId,
				followeeId,
			},
		});
	}

	@bindThis
	public async existsFollowing(followerId: MiUser['id'], followeeId: MiUser['id']): Promise<boolean> {
		return await this.followingsRepository.exists({
			where: {
				followerId,
				followeeId,
			},
		});
	}

	@bindThis
	public async updateFollowRequestId(followerId: MiUser['id'], followeeId: MiUser['id'], requestId: string): Promise<void> {
		await this.followingsRepository.update({
			followerId,
			followeeId,
		}, { requestId });
	}

	@bindThis
	public async findFollowedIds(followerId: MiUser['id'], followeeIds: MiUser['id'][]): Promise<MiFollowing[]> {
		return await this.followingsRepository.find({
			select: { followeeId: true },
			where: { followerId, followeeId: In(followeeIds) },
		});
	}

	@bindThis
	public async resolveFollowActivityId(followeeId: MiUser['id'], followerId: MiUser['id']): Promise<string | null> {
		const [request, following] = await Promise.all([
			this.followRequestsRepository.findOneBy({
				followeeId,
				followerId,
			}),
			this.followingsRepository.findOneBy({
				followeeId,
				followerId,
			}),
		]);
		return request?.requestId ?? following?.requestId ?? null;
	}

	@bindThis
	public async deleteFollowingAndDecrement(
		followingId: MiFollowing['id'],
		follower: MiUser,
		followee: MiUser,
	): Promise<boolean> {
		return await this.db.transaction(async em => {
			const txFollowings = em.getRepository(MiFollowing);
			const txUsers = em.getRepository(MiUser);

			// ユーザー削除時のカスケードと同じく、ユーザー行を先にロックする。
			// 並行する解除同士でもデッドロックしないよう、ユーザー ID の昇順でロックする。
			const orderedUserIds = [...new Set([follower.id, followee.id])].sort();
			for (const userId of orderedUserIds) {
				await txUsers.findOne({
					select: { id: true },
					where: { id: userId },
					lock: { mode: 'pessimistic_write' },
				});
			}

			const deleteResult = await txFollowings.delete(followingId);
			if (deleteResult?.affected === 0) {
				return false;
			}

			// Neither followee nor follower has moved.
			if (!follower.movedToUri && !followee.movedToUri) {
				//#region Decrement following / followers counts
				// 相互フォローの同時解除でトランザクション内の行ロックが AB-BA デッドロックしないよう、
				// ユーザー ID の昇順で順次更新する
				const updates: Array<{ id: MiUser['id']; column: 'followingCount' | 'followersCount' }> = [
					{ id: follower.id, column: 'followingCount' },
					{ id: followee.id, column: 'followersCount' },
				];
				updates.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
				for (const target of updates) {
					await txUsers.decrement({ id: target.id }, target.column, 1);
				}
				//#endregion
			} else {
				// Adjust following/followers counts
				const orderedUsers = [follower, followee].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
				for (const user of orderedUsers) {
					if (user.movedToUri) continue; // No need to update if the user has already moved.

					const nonMovedFollowees = await txFollowings.count({
						relations: {
							followee: true,
						},
						where: {
							followerId: user.id,
							followee: {
								movedToUri: IsNull(),
							},
						},
					});
					const nonMovedFollowers = await txFollowings.count({
						relations: {
							follower: true,
						},
						where: {
							followeeId: user.id,
							follower: {
								movedToUri: IsNull(),
							},
						},
					});
					await txUsers.update(
						{ id: user.id },
						{ followingCount: nonMovedFollowees, followersCount: nonMovedFollowers },
					);
				}
			}

			return true;
		});
	}

	@bindThis
	public getFollowees(userId: MiUser['id']) {
		return this.followingsRepository.createQueryBuilder('following')
			.select('following.followeeId')
			.where('following.followerId = :followerId', { followerId: userId })
			.getMany();
	}

	@bindThis
	public isFollowing(followerId: MiUser['id'], followeeId: MiUser['id']) {
		return this.followingsRepository.exists({
			where: {
				followerId,
				followeeId,
			},
		});
	}

	@bindThis
	public async isMutual(aUserId: MiUser['id'], bUserId: MiUser['id']) {
		const count = await this.followingsRepository.createQueryBuilder('following')
			.where(new Brackets(qb => {
				qb.where('following.followerId = :aUserId', { aUserId })
					.andWhere('following.followeeId = :bUserId', { bUserId });
			}))
			.orWhere(new Brackets(qb => {
				qb.where('following.followerId = :bUserId', { bUserId })
					.andWhere('following.followeeId = :aUserId', { aUserId });
			}))
			.getCount();

		return count === 2;
	}
}
