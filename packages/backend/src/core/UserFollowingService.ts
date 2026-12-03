/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable, OnModuleInit } from '@nestjs/common';
import type { MiPartialLocalUser, MiRemoteUser, MiUser } from '@/models/User.js';
import { bindThis } from '@/decorators.js';
import type { ThinUser } from '@/queue/types.js';
import { UserFollowCommandService } from '@/core/UserFollowCommandService.js';
import { UserFollowRequestService } from '@/core/UserFollowRequestService.js';
import { UserFollowingDeliveryService } from '@/core/UserFollowingDeliveryService.js';
import { UserFollowingStateService } from '@/core/UserFollowingStateService.js';
import type { FollowLocalUser, FollowRemoteUser, FollowUser, FollowUserShape } from '@/core/UserFollowingTypes.js';

/**
 * follow 系処理への既存入口。
 * 状態遷移や副作用の実装は各責務の service に移し、このクラスは呼び出し先の調整だけを行う。
 */
@Injectable()
export class UserFollowingService implements OnModuleInit {
	constructor(
		private userFollowCommandService: UserFollowCommandService,
		private userFollowRequestService: UserFollowRequestService,
		private userFollowingDeliveryService: UserFollowingDeliveryService,
		private userFollowingStateService: UserFollowingStateService,
	) {
	}

	onModuleInit() {
		this.userFollowCommandService.onModuleInit();
	}

	@bindThis
	public async deliverAccept(follower: MiRemoteUser, followee: MiPartialLocalUser, requestId?: string) {
		return await this.userFollowingDeliveryService.deliverAccept(follower, followee, requestId);
	}

	@bindThis
	public async follow(
		follower: ThinUser,
		followee: ThinUser,
		options: {
			requestId?: string,
			silent?: boolean,
			withReplies?: boolean,
		} = {},
	): Promise<void> {
		return await this.userFollowCommandService.follow(follower, followee, options);
	}

	@bindThis
	public async unfollow(
		follower: FollowUserShape,
		followee: FollowUserShape,
		silent = false,
		force = false,
	): Promise<void> {
		return await this.userFollowCommandService.unfollow(follower, followee, silent, force);
	}

	@bindThis
	public async createFollowRequest(
		follower: FollowUserShape,
		followee: FollowUserShape,
		requestId?: string,
		withReplies?: boolean,
	): Promise<void> {
		return await this.userFollowCommandService.createFollowRequest(follower, followee, requestId, withReplies);
	}

	@bindThis
	public async cancelFollowRequest(
		followee: FollowUserShape,
		follower: FollowUserShape,
	): Promise<void> {
		return await this.userFollowRequestService.cancelFollowRequest(followee, follower);
	}

	@bindThis
	public async acceptFollowRequest(
		followee: FollowUserShape,
		follower: MiUser,
	): Promise<void> {
		return await this.userFollowRequestService.acceptFollowRequest(followee, follower);
	}

	@bindThis
	public async acceptAllFollowRequests(
		user: Pick<MiUser, 'id' | 'host' | 'uri' | 'inbox' | 'sharedInbox'>,
	): Promise<void> {
		return await this.userFollowRequestService.acceptAllFollowRequests(user);
	}

	/**
	 * API following/request/reject
	 */
	@bindThis
	public async rejectFollowRequest(user: FollowLocalUser, follower: FollowUser, noSendActivity?: boolean): Promise<void> {
		return await this.userFollowRequestService.rejectFollowRequest(user, follower, noSendActivity);
	}

	/**
	 * API following/reject
	 */
	@bindThis
	public async rejectFollow(user: FollowLocalUser, follower: FollowUser): Promise<void> {
		return await this.userFollowCommandService.rejectFollow(user, follower);
	}

	/**
	 * AP Reject/Follow
	 */
	@bindThis
	public async remoteReject(actor: FollowRemoteUser, follower: FollowLocalUser): Promise<void> {
		return await this.userFollowRequestService.remoteReject(actor, follower);
	}

	@bindThis
	public getFollowees(userId: MiUser['id']) {
		return this.userFollowingStateService.getFollowees(userId);
	}

	@bindThis
	public isFollowing(followerId: MiUser['id'], followeeId: MiUser['id']) {
		return this.userFollowingStateService.isFollowing(followerId, followeeId);
	}

	@bindThis
	public async isMutual(aUserId: MiUser['id'], bUserId: MiUser['id']) {
		return await this.userFollowingStateService.isMutual(aUserId, bUserId);
	}
}
