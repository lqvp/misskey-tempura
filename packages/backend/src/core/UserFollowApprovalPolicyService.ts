/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import type { MiLocalUser, MiRemoteUser } from '@/models/User.js';
import { shouldRequireFollowApprovalByAccountAge } from '@/misc/should-require-follow-approval-by-account-age.js';
import { DI } from '@/di-symbols.js';
import type { FollowingsRepository, MiMeta, UserProfilesRepository } from '@/models/_.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { IdService } from '@/core/IdService.js';
import { AccountMoveService } from '@/core/AccountMoveService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { bindThis } from '@/decorators.js';

export type UserFollowApprovalDecision = {
	action: 'accept' | 'request' | 'reject';
	autoAcceptedFollowed: boolean;
};

@Injectable()
export class UserFollowApprovalPolicyService {
	constructor(
		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.followingsRepository)
		private followingsRepository: FollowingsRepository,

		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		private userEntityService: UserEntityService,
		private idService: IdService,
		private utilityService: UtilityService,
		private accountMoveService: AccountMoveService,
	) {
	}

	/**
	 * フォローを即座に成立させるか、リクエスト化するか、自動拒否するかだけを判定する。
	 * 通知・履歴・配送などの副作用は呼び出し側に残す。
	 */
	@bindThis
	public async evaluate(
		follower: MiLocalUser | MiRemoteUser,
		followee: MiLocalUser | MiRemoteUser,
	): Promise<UserFollowApprovalDecision> {
		const followeeProfile = await this.userProfilesRepository.findOneByOrFail({ userId: followee.id });
		const requiresApprovalByAccountAge = this.userEntityService.isLocalUser(followee) && shouldRequireFollowApprovalByAccountAge(
			followeeProfile,
			this.userEntityService.isRemoteUser(follower),
			// For remote users, the ID records when this server first discovered them.
			this.idService.parse(follower.id).date,
		);

		// フォロー対象が鍵アカウントである or
		// フォロー対象の設定でフォロワーのアカウント作成後の期間が不足している or
		// フォロワーがBotであり、フォロー対象がBotからのフォローに慎重である or
		// フォロワーがローカルユーザーであり、フォロー対象がリモートユーザーである or
		// フォロワーがローカルユーザーであり、フォロー対象がサイレンスされているサーバーである
		// 上記のいずれかに当てはまる場合はすぐフォローせずにフォローリクエストを発行しておく
		const requiresFollowRequest = followee.isLocked ||
			requiresApprovalByAccountAge ||
			(followeeProfile.carefulBot && follower.isBot) ||
			(this.userEntityService.isLocalUser(follower) && this.userEntityService.isRemoteUser(followee) && process.env.FORCE_FOLLOW_REMOTE_USER_FOR_TESTING !== 'true') ||
			(this.userEntityService.isLocalUser(followee) && this.userEntityService.isRemoteUser(follower) && this.utilityService.isSilencedHost(this.meta.silencedHosts, follower.host));

		if (!requiresFollowRequest) {
			return { action: 'accept', autoAcceptedFollowed: false };
		}

		let autoAccept = false;
		let autoAcceptedFollowed = false;

		// 鍵アカウントであっても、既にフォローされていた場合はスルー
		const isFollowing = await this.followingsRepository.exists({
			where: {
				followerId: follower.id,
				followeeId: followee.id,
			},
		});
		if (isFollowing) {
			autoAccept = true;
		}

		// フォローしているユーザーは自動承認オプション
		if (!autoAccept && (this.userEntityService.isLocalUser(followee) && followeeProfile.autoAcceptFollowed)) {
			const isFollowed = await this.followingsRepository.exists({
				where: {
					followerId: followee.id,
					followeeId: follower.id,
				},
			});

			if (isFollowed) {
				autoAccept = true;
				autoAcceptedFollowed = true;
			}
		}

		// Automatically accept if the follower is an account who has moved and the locked followee had accepted the old account.
		if (followee.isLocked && !autoAccept) {
			autoAccept = !!(await this.accountMoveService.validateAlsoKnownAs(
				follower,
				(oldSrc, newSrc) => this.followingsRepository.exists({
					where: {
						followeeId: followee.id,
						followerId: newSrc.id,
					},
				}),
				true,
			));
		}

		if (!autoAccept) {
			if (this.userEntityService.isLocalUser(followee) && followeeProfile.autoRejectFollowRequest) {
				return { action: 'reject', autoAcceptedFollowed };
			}

			return { action: 'request', autoAcceptedFollowed };
		}

		return { action: 'accept', autoAcceptedFollowed };
	}
}
