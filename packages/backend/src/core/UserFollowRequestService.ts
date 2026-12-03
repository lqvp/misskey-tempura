/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { shouldRequireFollowApprovalByAccountAge } from '@/misc/should-require-follow-approval-by-account-age.js';
import { DI } from '@/di-symbols.js';
import type { MiPartialLocalUser, MiUser } from '@/models/User.js';
import type { UserProfilesRepository, UsersRepository } from '@/models/_.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { IdService } from '@/core/IdService.js';
import { bindThis } from '@/decorators.js';
import { HistoryService } from '@/core/HistoryService.js';
import { UserFollowingStateService } from '@/core/UserFollowingStateService.js';
import { UserFollowCommandService } from '@/core/UserFollowCommandService.js';
import { UserFollowingDeliveryService } from '@/core/UserFollowingDeliveryService.js';
import { UserFollowingEventService } from '@/core/UserFollowingEventService.js';
import type { FollowLocalUser, FollowRemoteUser, FollowUser, FollowUserShape } from '@/core/UserFollowingTypes.js';

@Injectable()
export class UserFollowRequestService {
	constructor(
		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		private userEntityService: UserEntityService,
		private idService: IdService,
		private userFollowingStateService: UserFollowingStateService,
		private userFollowCommandService: UserFollowCommandService,
		private userFollowingDeliveryService: UserFollowingDeliveryService,
		private userFollowingEventService: UserFollowingEventService,
		private historyService: HistoryService,
	) {
	}

	@bindThis
	public async cancelFollowRequest(
		followee: FollowUserShape,
		follower: FollowUserShape,
	): Promise<void> {
		const request = await this.userFollowingStateService.findFollowRequest(followee.id, follower.id);

		if (this.userEntityService.isRemoteUser(followee)) {
			const followActivityId = request != null ? this.userFollowingDeliveryService.getLocalFollowRequestActivityId(request) : undefined;

			if (this.userEntityService.isLocalUser(follower)) { // 本来このチェックは不要だけどTSに怒られるので
				this.userFollowingDeliveryService.deliverUndoFollow(follower, followee, followActivityId);
			}
		}

		if (request == null) {
			// throw new IdentifiableError('17447091-ce07-46dd-b331-c1fd4f15b1e7', 'request not found');
			// 本来ならエラーを返すが、フォローリクエストの自動拒否機能の関係上、エラーを返さずに無視する
			return;
		}

		await this.userFollowingStateService.deleteFollowRequestByPair(followee.id, follower.id);

		this.userFollowingEventService.publishMeUpdated(followee);
	}

	@bindThis
	public async acceptFollowRequest(
		followee: FollowUserShape,
		follower: MiUser,
	): Promise<void> {
		const request = await this.userFollowingStateService.findFollowRequest(followee.id, follower.id);

		if (request == null) {
			throw new IdentifiableError('8884c2dd-5795-4ac9-b27e-6a01d38190f9', 'No follow request.');
		}

		// 後で Undo / Reject するときに元の Follow を参照できるよう、Follow アクティビティの ID を引き継ぐ
		const followActivityId = this.userEntityService.isLocalUser(follower) && this.userEntityService.isRemoteUser(followee)
			? this.userFollowingDeliveryService.getLocalFollowRequestActivityId(request)
			: request.requestId;

		await this.userFollowCommandService.establishFollowing(followee, follower, false, request.withReplies, followActivityId);

		if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee)) {
			this.userFollowingDeliveryService.deliverAccept(follower, followee as MiPartialLocalUser, request.requestId ?? undefined);
		}

		this.userFollowingEventService.publishMeUpdated(followee);

		const fullFollowee = await this.usersRepository.findOneByOrFail({ id: followee.id });
		await this.historyService.addFollowRequestAcceptedHistory(follower, fullFollowee);
	}

	@bindThis
	public async acceptAllFollowRequests(
		user: Pick<MiUser, 'id' | 'host' | 'uri' | 'inbox' | 'sharedInbox'>,
	): Promise<void> {
		const requests = await this.userFollowingStateService.findFollowRequestsForFollowee(user.id);
		if (requests.length === 0) {
			return;
		}

		// フォローを受ける側がリクエストを送ってきた側を既にフォローしているか確認するため、下記を取得する
		// - フォローを受ける側のユーザプロファイル
		// - フォローを送る側のユーザ情報一覧
		const profile = await this.userProfilesRepository.findOneByOrFail({ userId: user.id });
		const followed = profile.autoAcceptFollowed
			? await this.userFollowingStateService.findFollowedIds(user.id, requests.map(request => request.followerId))
			: [];
		const followedIds = new Set(followed.map(following => following.followeeId));

		for (const request of requests) {
			const follower = request.follower;
			if (follower == null) {
				continue;
			}

			if (shouldRequireFollowApprovalByAccountAge(
				profile,
				this.userEntityService.isRemoteUser(follower),
				this.idService.parse(follower.id).date,
			)) {
				if (!followedIds.has(follower.id)) {
					// フォロー承認が必要（自動承認されるべきではない）と判断され、かつ
					// まだフォローしていない相手からのリクエストは自動承認せずスキップする
					continue;
				}
			}

			try {
				await this.acceptFollowRequest(user, follower);
			} catch (err) {
				// 処理中に取り消されたリクエストはスキップする。
				if (!(err instanceof IdentifiableError) || err.id !== '8884c2dd-5795-4ac9-b27e-6a01d38190f9') {
					throw err;
				}
			}
		}
	}

	/**
	 * API following/request/reject
	 */
	@bindThis
	public async rejectFollowRequest(user: FollowLocalUser, follower: FollowUser, noSendActivity?: boolean): Promise<void> {
		if (this.userEntityService.isRemoteUser(follower) && !noSendActivity) {
			this.userFollowingDeliveryService.deliverRejectForStoredFollow(user, follower);
		}

		await this.removeFollowRequest(user, follower);

		if (this.userEntityService.isLocalUser(follower)) {
			this.userFollowingEventService.publishUnfollowToFollower(user, follower);
		}

		const fullFollower = await this.usersRepository.findOneByOrFail({ id: follower.id });
		const fullFollowee = await this.usersRepository.findOneByOrFail({ id: user.id });
		await this.historyService.addFollowRequestRejectedHistory(fullFollower, fullFollowee);
	}

	/**
	 * AP Reject/Follow
	 */
	@bindThis
	public async remoteReject(actor: FollowRemoteUser, follower: FollowLocalUser): Promise<void> {
		await this.removeFollowRequest(actor, follower);
		await this.userFollowCommandService.removeEstablishedFollow(actor, follower);
		this.userFollowingEventService.publishUnfollowToFollower(actor, follower);
	}

	/**
	 * Remove follow request record
	 */
	@bindThis
	private async removeFollowRequest(followee: FollowUser, follower: FollowUser): Promise<void> {
		const request = await this.userFollowingStateService.findFollowRequest(followee.id, follower.id);

		if (!request) return;

		await this.userFollowingEventService.notifyFollowRequestRejected(followee, follower);
		await this.userFollowingStateService.deleteFollowRequestById(request.id);
	}
}
