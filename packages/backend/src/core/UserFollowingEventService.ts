/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import type { MiUser } from '@/models/User.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { NotificationService } from '@/core/NotificationService.js';
import { UserWebhookService } from '@/core/UserWebhookService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { CacheService } from '@/core/CacheService.js';
import { QueueService } from '@/core/QueueService.js';
import { RoleService } from '@/core/RoleService.js';
import { bindThis } from '@/decorators.js';
import type { FollowUserReference } from '@/core/UserFollowingTypes.js';

@Injectable()
export class UserFollowingEventService {
	constructor(
		private cacheService: CacheService,
		private userEntityService: UserEntityService,
		private globalEventService: GlobalEventService,
		private notificationService: NotificationService,
		private webhookService: UserWebhookService,
		private queueService: QueueService,
		private roleService: RoleService,
	) {
	}

	@bindThis
	public async notifyFollowRequestAccepted(follower: FollowUserReference, followee: FollowUserReference): Promise<void> {
		if (follower.host === null) {
			const profile = await this.cacheService.userProfileCache.fetch(followee.id);

			this.notificationService.createNotification(follower.id, 'followRequestAccepted', {
				message: profile.followedMessage,
			}, followee.id);
		}
	}

	@bindThis
	public publishInternalFollow(follower: FollowUserReference, followee: FollowUserReference): void {
		this.globalEventService.publishInternalEvent('follow', { followerId: follower.id, followeeId: followee.id });
	}

	@bindThis
	public publishInternalUnfollow(follower: MiUser, followee: MiUser): void {
		this.globalEventService.publishInternalEvent('unfollow', { followerId: follower.id, followeeId: followee.id });
	}

	@bindThis
	public publishFollowEvents(follower: FollowUserReference, followee: FollowUserReference, silent: boolean): void {
		if (this.userEntityService.isLocalUser(follower) && !silent) {
			// Publish follow event
			this.userEntityService.pack(followee.id, follower, {
				schema: 'UserDetailedNotMe',
			}).then(async packed => {
				this.globalEventService.publishMainStream(follower.id, 'follow', packed);
				this.webhookService.enqueueUserWebhook(follower.id, 'follow', { user: packed });
			});
		}

		// Publish followed event
		if (this.userEntityService.isLocalUser(followee)) {
			this.userEntityService.pack(follower.id, followee).then(async packed => {
				this.globalEventService.publishMainStream(followee.id, 'followed', packed);
				this.webhookService.enqueueUserWebhook(followee.id, 'followed', { user: packed });
			});

			// 通知を作成
			this.notificationService.createNotification(followee.id, 'follow', {
			}, follower.id);
		}
	}

	/**
	 * フォロワー本人へ unfollow を通知する。呼び出し側は現行同様 await しない。
	 */
	@bindThis
	public async publishUnfollowToFollower(followee: FollowUserReference, follower: FollowUserReference): Promise<void> {
		const packedFollowee = await this.userEntityService.pack(followee.id, follower, {
			schema: 'UserDetailedNotMe',
		});

		this.globalEventService.publishMainStream(follower.id, 'unfollow', packedFollowee);
		this.webhookService.enqueueUserWebhook(follower.id, 'unfollow', { user: packedFollowee });
	}

	/**
	 * フォローされていたローカルユーザーへ unfollow を通知する。
	 */
	@bindThis
	public async publishUnfollowToFollowee(follower: MiUser, followee: MiUser): Promise<void> {
		const policies = await this.roleService.getUserPolicies(follower.id);
		if (!policies.canUseUnFollowNotification) return;

		this.userEntityService.pack(followee.id, follower, {
			schema: 'UserDetailedNotMe',
		}).then(async packed => {
			this.globalEventService.publishMainStream(followee.id, 'unfollow', packed);

			const webhooks = (await this.webhookService.getActiveWebhooks()).filter(x => x.userId === followee.id && x.on.includes('unfollow'));
			for (const webhook of webhooks) {
				this.queueService.userWebhookDeliver(webhook, 'unfollow', {
					user: packed,
				});
			}
		});

		// 通知を作成
		this.notificationService.createNotification(followee.id, 'unfollow', {
		}, follower.id);
	}

	@bindThis
	public publishReceiveFollowRequest(follower: FollowUserReference, followee: FollowUserReference): void {
		if (!this.userEntityService.isLocalUser(followee)) return;

		// Publish receiveRequest event
		this.userEntityService.pack(follower.id, followee).then(packed => this.globalEventService.publishMainStream(followee.id, 'receiveFollowRequest', packed));

		this.publishMeUpdated(followee);

		// 通知を作成
		this.notificationService.createNotification(followee.id, 'receiveFollowRequest', {
		}, follower.id);
	}

	@bindThis
	public publishMeUpdated(user: FollowUserReference): void {
		this.userEntityService.pack(user.id, user, {
			schema: 'MeDetailed',
		}).then(packed => this.globalEventService.publishMainStream(user.id, 'meUpdated', packed));
	}

	@bindThis
	public async notifyFollowRequestRejected(followee: FollowUserReference, follower: FollowUserReference): Promise<void> {
		// 通知を作成
		const profile = await this.cacheService.userProfileCache.fetch(followee.id);
		this.notificationService.createNotification(follower.id, 'followRequestRejected', {
			message: profile.followedMessage,
		}, followee.id);
	}
}
