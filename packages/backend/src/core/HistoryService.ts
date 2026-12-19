/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { SelectQueryBuilder, Brackets, Repository } from 'typeorm';
import { MiUser } from '@/models/User.js';
import { CacheService } from '@/core/CacheService.js';
import { QueryService } from '@/core/QueryService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { MiFollowHistory } from '@/models/FollowHistory.js';
import { MiFollowRequestHistory } from '@/models/FollowRequestHistory.js';
import { RoleService } from '@/core/RoleService.js';
import { IdService } from '@/core/IdService.js';
import { DI } from '@/di-symbols.js';
import type { FollowHistoryRepository, FollowRequestHistoryRepository } from '@/models/_.js';

type HistoryTypeSets<TType extends string> = {
	fromTypes: readonly TType[];
	toTypes: readonly TType[];
	blockedUserFilterExemptTypes: readonly TType[];
};

type HistoryQueryParams<TType extends string> = {
	type?: TType | null;
	sinceId?: string;
	untilId?: string;
	limit: number;
	delete?: boolean;
};

const followHistoryTypeSets = {
	fromTypes: ['follow', 'unFollow', 'blocked', 'unBlocked'],
	toTypes: ['wasFollow', 'wasUnFollow', 'wasBlocked', 'wasUnBlocked'],
	blockedUserFilterExemptTypes: ['blocked', 'unBlocked', 'wasBlocked', 'wasUnBlocked'],
} as const satisfies HistoryTypeSets<MiFollowHistory['type']>;

const followRequestHistoryTypeSets = {
	fromTypes: ['sent', 'wasApproved', 'wasRejected', 'wasBlocked', 'wasUnBlocked'],
	toTypes: ['received', 'approved', 'rejected'],
	blockedUserFilterExemptTypes: ['wasBlocked', 'wasUnBlocked'],
} as const satisfies HistoryTypeSets<MiFollowRequestHistory['type']>;

@Injectable()
export class HistoryService {
	constructor(
		private cacheService: CacheService,
		private queryService: QueryService,
		private userEntityService: UserEntityService,
		private roleService: RoleService,
		private idService: IdService,
		@Inject(DI.followHistoryRepository)
		private followHistoryRepository: FollowHistoryRepository,
		@Inject(DI.followRequestHistoryRepository)
		private followRequestHistoryRepository: FollowRequestHistoryRepository,
	) {}

	private async addHistoryEntry<
		TEntity extends MiFollowHistory | MiFollowRequestHistory,
	>(
		repository: Repository<TEntity>,
		type: TEntity['type'],
		fromUserId: string,
		toUserId: string,
	) {
		await repository.insert({
			id: this.idService.gen(),
			type: type,
			fromUserId,
			toUserId,
			timestamp: new Date(),
		} as any);
	}

	private async createHistory<
		TEntity extends MiFollowHistory | MiFollowRequestHistory,
	>(
		repository: Repository<TEntity>,
		userA: MiUser,
		userB: MiUser,
		typeA: TEntity['type'],
		typeB: TEntity['type'],
	) {
		const [policiesA, policiesB] = await Promise.all([
			this.roleService.getUserPolicies(userA.id),
			this.roleService.getUserPolicies(userB.id),
		]);

		const promises = [];

		if (this.userEntityService.isLocalUser(userA) && policiesA.canReadFollowHistory) {
			promises.push(this.addHistoryEntry(repository, typeA, userA.id, userB.id));
		}
		if (this.userEntityService.isLocalUser(userB) && policiesB.canReadFollowHistory) {
			promises.push(this.addHistoryEntry(repository, typeB, userA.id, userB.id));
		}

		await Promise.all(promises);
	}

	public async addFollowHistory(follower: MiUser, followee: MiUser) {
		await this.createHistory(this.followHistoryRepository, follower, followee, 'follow', 'wasFollow');
	}

	public async addUnfollowHistory(follower: MiUser, followee: MiUser) {
		await this.createHistory(this.followHistoryRepository, follower, followee, 'unFollow', 'wasUnFollow');
	}

	public async addBlockHistory(blocker: MiUser, blockee: MiUser) {
		await this.createHistory(this.followHistoryRepository, blocker, blockee, 'blocked', 'wasBlocked');
	}

	public async addUnblockHistory(blocker: MiUser, blockee: MiUser) {
		await this.createHistory(this.followHistoryRepository, blocker, blockee, 'unBlocked', 'wasUnBlocked');
	}

	public async addFollowRequestHistory(follower: MiUser, followee: MiUser) {
		await this.createHistory(this.followRequestHistoryRepository, follower, followee, 'sent', 'received');
	}

	public async addFollowRequestAcceptedHistory(follower: MiUser, followee: MiUser) {
		await this.createHistory(this.followRequestHistoryRepository, follower, followee, 'wasApproved', 'approved');
	}

	public async addFollowRequestRejectedHistory(follower: MiUser, followee: MiUser) {
		await this.createHistory(this.followRequestHistoryRepository, follower, followee, 'wasRejected', 'rejected');
	}

	public async executeFollowHistoryQuery(ps: HistoryQueryParams<MiFollowHistory['type']>, me: MiUser) {
		return this.executeHistoryQuery(
			this.followHistoryRepository,
			ps,
			me,
			followHistoryTypeSets,
			async () => {
				await this.cacheService.userFollowingsCache.delete(me.id);
			},
		);
	}

	public async executeFollowRequestHistoryQuery(ps: HistoryQueryParams<MiFollowRequestHistory['type']>, me: MiUser) {
		return this.executeHistoryQuery(
			this.followRequestHistoryRepository,
			ps,
			me,
			followRequestHistoryTypeSets,
		);
	}

	private async executeHistoryQuery<TEntity extends MiFollowHistory | MiFollowRequestHistory>(
		repository: Repository<TEntity>,
		ps: HistoryQueryParams<TEntity['type']>,
		me: MiUser,
		typeSets: HistoryTypeSets<TEntity['type']>,
		beforeDelete?: () => Promise<void>,
	) {
		if (ps.delete) {
			await beforeDelete?.();
			await this.createDeleteQuery(
				repository,
				me.id,
				typeSets.fromTypes,
				typeSets.toTypes,
			).execute();
			return [];
		}

		const query = this.queryService.makePaginationQuery(
			repository.createQueryBuilder('history'),
			ps.sinceId,
			ps.untilId,
		)
			.leftJoinAndSelect('history.fromUser', 'fromUser')
			.leftJoinAndSelect('history.toUser', 'toUser');

		const type = ps.type;
		const direction = type == null ? undefined :
			typeSets.fromTypes.includes(type) ? 'fromUserId' :
			typeSets.toTypes.includes(type) ? 'toUserId' :
			undefined;
		if (type == null || direction == null) {
			this.applyDefaultTypeCondition(query, me.id, typeSets.fromTypes, typeSets.toTypes);
		} else {
			this.applyTypeCondition(query, direction, type, me.id);
		}

		await this.applyBlockedUsersFilter(query, me, typeSets.blockedUserFilterExemptTypes);

		const histories = await query
			.orderBy('history.timestamp', 'DESC')
			.take(ps.limit)
			.getMany();

		return this.mapHistories(histories, me);
	}

	private createDeleteQuery<TEntity extends MiFollowHistory | MiFollowRequestHistory>(
		repository: Repository<TEntity>,
		meId: string,
		fromTypes: readonly TEntity['type'][],
		toTypes: readonly TEntity['type'][],
	) {
		return repository.createQueryBuilder()
			.delete()
			.from(repository.metadata.tableName)
			.where(new Brackets(qb => {
				qb.where(new Brackets(qb2 => {
					qb2.where('fromUserId = :meId', { meId })
						.andWhere('type IN (:...fromTypes)', { fromTypes });
				}))
					.orWhere(new Brackets(qb2 => {
						qb2.where('toUserId = :meId', { meId })
							.andWhere('type IN (:...toTypes)', { toTypes });
					}));
			}));
	}

	private applyTypeCondition(
		query: SelectQueryBuilder<any>,
		field: 'fromUserId' | 'toUserId',
		type: string,
		meId: string,
	) {
		query.andWhere(`history.${field} = :meId`, { meId })
			.andWhere('history.type = :type', { type });
	}

	private applyDefaultTypeCondition(
		query: SelectQueryBuilder<any>,
		meId: string,
		fromTypes: readonly string[],
		toTypes: readonly string[],
	) {
		query.andWhere(new Brackets(qb => {
			qb.where(new Brackets(qb2 => {
				qb2.where('history.fromUserId = :meId', { meId })
					.andWhere('history.type IN (:...fromTypes)', { fromTypes });
			}))
				.orWhere(new Brackets(qb2 => {
					qb2.where('history.toUserId = :meId', { meId })
						.andWhere('history.type IN (:...toTypes)', { toTypes });
				}));
		}));
	}

	private async applyBlockedUsersFilter(
		query: SelectQueryBuilder<any>,
		me: MiUser,
		exemptTypes: readonly string[],
	) {
		const blockedUserIds = await this.cacheService.userBlockedCache.fetch(me.id);
		if (blockedUserIds.size > 0) {
			query.andWhere(new Brackets(qb => {
				qb.where('history.type IN (:...exemptTypes)', { exemptTypes })
					.orWhere(new Brackets(qb2 => {
						qb2.where('history.fromUserId NOT IN (:...blockedUserIds)', { blockedUserIds: Array.from(blockedUserIds) })
							.andWhere('history.toUserId NOT IN (:...blockedUserIds)', { blockedUserIds: Array.from(blockedUserIds) });
					}));
			}));
		}
	}

	private async mapHistories(
		histories: any[],
		me: MiUser,
	) {
		const userFollowings = await this.cacheService.userFollowingsCache.fetch(me.id);
		return Promise.all(histories.map(async (history) => ({
			id: history.id,
			type: history.type,
			fromUser: await this.userEntityService.pack(history.fromUser ?? history.fromUserId, me),
			toUser: await this.userEntityService.pack(history.toUser ?? history.toUserId, me),
			timestamp: history.timestamp.toISOString(),
			isFollowing: Object.hasOwn(userFollowings, history.fromUserId),
		})));
	}
}
