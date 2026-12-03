/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { MiLocalUser, MiRemoteUser, MiUser } from '@/models/User.js';
import type { MiFollowing } from '@/models/Following.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { DI } from '@/di-symbols.js';
import type { MiMeta, UserProfilesRepository, UsersRepository } from '@/models/_.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { bindThis } from '@/decorators.js';
import { UserBlockingService } from '@/core/UserBlockingService.js';
import { CacheService } from '@/core/CacheService.js';
import { RoleService } from '@/core/RoleService.js';
import type { ThinUser } from '@/queue/types.js';
import { HistoryService } from '@/core/HistoryService.js';
import { UserFollowingStateService } from '@/core/UserFollowingStateService.js';
import { UserFollowApprovalPolicyService } from '@/core/UserFollowApprovalPolicyService.js';
import { UserFollowingDeliveryService } from '@/core/UserFollowingDeliveryService.js';
import { UserFollowingEventService } from '@/core/UserFollowingEventService.js';
import { UserFollowingStatisticsService } from '@/core/UserFollowingStatisticsService.js';
import type { FollowLocalUser, FollowRemoteUser, FollowUser, FollowUserReference, FollowUserShape } from '@/core/UserFollowingTypes.js';
import Logger from '../logger.js';

const logger = new Logger('following/create');

@Injectable()
export class UserFollowCommandService implements OnModuleInit {
	private userBlockingService: UserBlockingService;

	constructor(
		private moduleRef: ModuleRef,

		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		private roleService: RoleService,
		private cacheService: CacheService,
		private userEntityService: UserEntityService,
		private userFollowingStateService: UserFollowingStateService,
		private followApprovalPolicyService: UserFollowApprovalPolicyService,
		private userFollowingDeliveryService: UserFollowingDeliveryService,
		private userFollowingEventService: UserFollowingEventService,
		private userFollowingStatisticsService: UserFollowingStatisticsService,
		private historyService: HistoryService,
	) {
	}

	onModuleInit() {
		this.userBlockingService = this.moduleRef.get('UserBlockingService');
	}

	@bindThis
	public async follow(
		_follower: ThinUser,
		_followee: ThinUser,
		{ requestId, silent = false, withReplies }: {
			requestId?: string,
			silent?: boolean,
			withReplies?: boolean,
		} = {},
	): Promise<void> {
		/**
		 * 必ず最新のユーザー情報を取得する
		 */
		const [follower, followee] = await Promise.all([
			this.usersRepository.findOneByOrFail({ id: _follower.id }),
			this.usersRepository.findOneByOrFail({ id: _followee.id }),
		]) as [MiLocalUser | MiRemoteUser, MiLocalUser | MiRemoteUser];

		if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isRemoteUser(followee)) {
			// What?
			throw new Error('Remote user cannot follow remote user.');
		}

		// check blocking
		const [blocking, blocked] = await Promise.all([
			this.userBlockingService.checkBlocked(follower.id, followee.id),
			this.userBlockingService.checkBlocked(followee.id, follower.id),
		]);

		if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee) && blocked) {
			// リモートフォローを受けてブロックしていた場合は、エラーにするのではなくRejectを送り返しておしまい。
			this.userFollowingDeliveryService.deliverRejectForFollowActivity(followee, follower, requestId);
			return;
		} else if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee) && blocking) {
			// リモートフォローを受けてブロックされているはずの場合だったら、ブロック解除しておく。
			await this.userBlockingService.unblock(follower, followee);
		} else {
			// それ以外は単純に例外
			if (blocking) throw new IdentifiableError('710e8fb0-b8c3-4922-be49-d5d93d8e6a6e', 'blocking');
			if (blocked) throw new IdentifiableError('3338392a-f764-498d-8855-db939dcf8c48', 'blocked');
		}

		if (await this.userFollowingStateService.existsFollowing(follower.id, followee.id)) {
			// すでにフォロー関係が存在している場合
			if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee)) {
				if (requestId != null) {
					// 以後の Reject が最新の Follow を参照するように更新しておく
					await this.userFollowingStateService.updateFollowRequestId(follower.id, followee.id, requestId);
				}

				// リモート → ローカル: acceptを送り返しておしまい
				this.userFollowingDeliveryService.deliverAccept(follower, followee, requestId);
				return;
			}
			if (this.userEntityService.isLocalUser(follower)) {
				// ローカル → リモート/ローカル: 例外
				throw new IdentifiableError('ec3f65c0-a9d1-47d9-8791-b2e7b9dcdced', 'already following');
			}
		}

		const approvalDecision = await this.followApprovalPolicyService.evaluate(follower, followee);

		if (approvalDecision.autoAcceptedFollowed) {
			await this.historyService.addFollowRequestHistory(follower, followee);
			await this.historyService.addFollowRequestAcceptedHistory(follower, followee);
		}

		if (approvalDecision.action === 'reject') {
			// autoAcceptが無効かつautoRejectが有効な場合はフォローリクエストを拒否する
			if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee)) {
				// リモートからならRejectを返す
				this.userFollowingDeliveryService.deliverRejectForFollowActivity(followee, follower, requestId);
			}

			// ローカルユーザーに対しては敢えてpublishUnfollowせずにお茶を濁す
			// フォローできない不具合と勘違いされたりフォローリクエストを連打される可能性があるため
			return;
		}

		if (approvalDecision.action === 'request') {
			await this.createFollowRequest(follower, followee, requestId, withReplies);
			return;
		}

		await this.establishFollowing(followee, follower, silent, withReplies, requestId ?? null);

		if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee)) {
			this.userFollowingDeliveryService.deliverAccept(follower, followee, requestId);
		}
	}

	/**
	 * follow コマンドが要求状態へ遷移させるときの副作用を実行する。
	 * approve/reject/cancel の状態遷移は UserFollowRequestService 側に置く。
	 */
	@bindThis
	public async createFollowRequest(
		follower: FollowUserShape,
		followee: FollowUserShape,
		requestId?: string,
		withReplies?: boolean,
	): Promise<void> {
		if (follower.id === followee.id) return;

		// check blocking
		const [blocking, blocked] = await Promise.all([
			this.userBlockingService.checkBlocked(follower.id, followee.id),
			this.userBlockingService.checkBlocked(followee.id, follower.id),
		]);

		if (blocking) throw new Error('blocking');
		if (blocked) throw new Error('blocked');

		const followRequest = await this.userFollowingStateService.createFollowRequest(follower, followee, requestId, withReplies);

		this.userFollowingEventService.publishReceiveFollowRequest(follower, followee);

		if (this.userEntityService.isLocalUser(follower) && this.userEntityService.isRemoteUser(followee)) {
			this.userFollowingDeliveryService.deliverFollowRequest(follower, followee, followRequest);
		}

		const fullFollower = await this.usersRepository.findOneByOrFail({ id: follower.id });
		const fullFollowee = await this.usersRepository.findOneByOrFail({ id: followee.id });
		await this.historyService.addFollowRequestHistory(fullFollower, fullFollowee);
	}

	/**
	 * フォロー関係の永続化と、その成立に伴う副作用を現行順序で実行する。
	 * follow request 承認時にも同じ成立処理を使う。
	 */
	@bindThis
	public async establishFollowing(
		followee: FollowUserShape,
		follower: FollowUserShape,
		silent = false,
		withReplies?: boolean,
		requestId: string | null = null,
	): Promise<void> {
		const createResult = await this.userFollowingStateService.createFollowing(followee, follower, withReplies, requestId);
		if (createResult !== 'inserted') return;

		// 通知を作成
		await this.userFollowingEventService.notifyFollowRequestAccepted(follower, followee);

		this.userFollowingEventService.publishInternalFollow(follower, followee);

		const [followeeUser, followerUser] = await Promise.all([
			this.usersRepository.findOneByOrFail({ id: followee.id }),
			this.usersRepository.findOneByOrFail({ id: follower.id }),
		]);

		// Neither followee nor follower has moved.
		if (!followeeUser.movedToUri && !followerUser.movedToUri) {
			//#region Increment counts
			await this.userFollowingStateService.incrementFollowCounts(follower.id, followee.id);
			//#endregion

			this.userFollowingStatisticsService.recordFollow(followerUser, followeeUser);
		}

		this.userFollowingEventService.publishFollowEvents(follower, followee, silent);

		const policies = await this.roleService.getUserPolicies(followee.id);
		// フォローバックの処理を追加
		if (this.userEntityService.isLocalUser(followee) && policies.canAutoFollowBack) {
			const followeeProfile = await this.userProfilesRepository.findOneBy({ userId: followee.id });
			if (followeeProfile?.autoFollowBack) {
				// すでにフォローしているかチェック
				const alreadyFollowing = await this.userFollowingStateService.existsFollowing(followee.id, follower.id);

				if (!alreadyFollowing) {
					// フォローバックを実行
					await this.follow(followee, follower, { silent: true });
				}
			}
		}

		const fullFollower = await this.usersRepository.findOneByOrFail({ id: follower.id });
		const fullFollowee = await this.usersRepository.findOneByOrFail({ id: followee.id });
		await this.historyService.addFollowHistory(fullFollower, fullFollowee);
	}

	@bindThis
	public async unfollow(
		follower: FollowUserShape,
		followee: FollowUserShape,
		silent = false,
		force = false,
	): Promise<void> {
		// フォロー解除できないユーザーの場合 (アカウント削除に伴う強制解除時は除く)
		if (
			!force &&
			follower.host == null &&
			this.meta.forciblyFollowedUsers.includes(followee.id) &&
			!await this.roleService.isModerator(follower)
		) {
			throw new IdentifiableError('19f25f61-0141-4683-99dc-217a88d633cb', 'You cannot unfollow that user due to server policy.');
		}

		const following = await this.userFollowingStateService.findFollowingWithUsers(followee.id, follower.id);

		if (following === null || !following.follower || !following.followee) {
			logger.warn('フォロー解除がリクエストされましたがフォローしていませんでした');
			return;
		}

		const deleted = await this.userFollowingStateService.deleteFollowingAndDecrement(following.id, following.follower, following.followee);
		if (!deleted) {
			return;
		}

		void Promise.resolve()
			.then(() => this.cacheService.userFollowingsCache.delete(follower.id))
			.catch(err => logger.warn(`Failed to invalidate followings cache for ${follower.id}: ${err}`));

		this.userFollowingEventService.publishInternalUnfollow(following.follower, following.followee);
		this.userFollowingStatisticsService.recordUnfollow(following.follower, following.followee);

		if (!silent && this.userEntityService.isLocalUser(follower)) {
			// Publish unfollow event
			this.userFollowingEventService.publishUnfollowToFollower(followee, follower);
		}

		if (this.userEntityService.isLocalUser(follower) && this.userEntityService.isRemoteUser(followee)) {
			this.userFollowingDeliveryService.deliverUndoFollow(follower, followee, following.requestId ?? undefined);
		}

		if (this.userEntityService.isLocalUser(followee) && this.userEntityService.isRemoteUser(follower)) {
			// local user has null host
			this.userFollowingDeliveryService.deliverRejectForFollowActivity(followee as FollowLocalUser, follower as FollowRemoteUser, following.requestId ?? undefined);
		}

		// UnFollow
		if (!silent && this.userEntityService.isLocalUser(followee)) {
			await this.userFollowingEventService.publishUnfollowToFollowee(following.follower, following.followee);
		}

		await this.historyService.addUnfollowHistory(following.follower, following.followee);
	}

	/**
	 * API following/reject
	 */
	@bindThis
	public async rejectFollow(user: FollowLocalUser, follower: FollowUser): Promise<void> {
		const removed = await this.removeEstablishedFollow(user, follower);
		if (!removed) return;

		if (this.userEntityService.isRemoteUser(follower)) {
			this.userFollowingDeliveryService.deliverRejectForStoredFollow(user, follower, removed.requestId);
		}

		if (this.userEntityService.isLocalUser(follower)) {
			this.userFollowingEventService.publishUnfollowToFollower(user, follower);
		}
	}

	/**
	 * 成立済みフォローだけを削除し、内部 unfollow イベントと統計を更新する。
	 */
	@bindThis
	public async removeEstablishedFollow(followee: FollowUserReference, follower: FollowUserReference): Promise<MiFollowing | null> {
		const following = await this.userFollowingStateService.findFollowingWithUsers(followee.id, follower.id);

		if (!following || !following.followee || !following.follower) return null;

		const deleted = await this.userFollowingStateService.deleteFollowingAndDecrement(following.id, following.follower, following.followee);
		if (!deleted) return null;

		this.userFollowingEventService.publishInternalUnfollow(following.follower, following.followee);
		this.userFollowingStatisticsService.recordUnfollow(following.follower, following.followee);
		return following;
	}
}
