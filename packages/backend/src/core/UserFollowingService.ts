/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Brackets, DataSource, In, IsNull } from 'typeorm';
import type { MiLocalUser, MiPartialLocalUser, MiPartialRemoteUser, MiRemoteUser } from '@/models/User.js';
import { MiUser } from '@/models/User.js';
import { MiFollowing } from '@/models/Following.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { QueueService } from '@/core/QueueService.js';
import PerUserFollowingChart from '@/core/chart/charts/per-user-following.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { IdService } from '@/core/IdService.js';
import { isDuplicateKeyValueError } from '@/misc/is-duplicate-key-value-error.js';
import { shouldRequireFollowApprovalByAccountAge } from '@/misc/should-require-follow-approval-by-account-age.js';
import InstanceChart from '@/core/chart/charts/instance.js';
import { FederatedInstanceService } from '@/core/FederatedInstanceService.js';
import { UserWebhookService } from '@/core/UserWebhookService.js';
import { NotificationService } from '@/core/NotificationService.js';
import { DI } from '@/di-symbols.js';
import type { FollowingsRepository, FollowRequestsRepository, InstancesRepository, MiMeta, UserProfilesRepository, UsersRepository } from '@/models/_.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { bindThis } from '@/decorators.js';
import { UserBlockingService } from '@/core/UserBlockingService.js';
import { CacheService } from '@/core/CacheService.js';
import type { Config } from '@/config.js';
import { AccountMoveService } from '@/core/AccountMoveService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { RoleService } from '@/core/RoleService.js';
import type { ThinUser } from '@/queue/types.js';
import { HistoryService } from '@/core/HistoryService.js';
import Logger from '../logger.js';

const logger = new Logger('following/create');

type Local = MiLocalUser | {
	id: MiLocalUser['id'];
	host: MiLocalUser['host'];
	uri: MiLocalUser['uri']
};
type Remote = MiRemoteUser | {
	id: MiRemoteUser['id'];
	host: MiRemoteUser['host'];
	uri: MiRemoteUser['uri'];
	inbox: MiRemoteUser['inbox'];
};
type Both = Local | Remote;

@Injectable()
export class UserFollowingService implements OnModuleInit {
	private userBlockingService: UserBlockingService;

	constructor(
		private moduleRef: ModuleRef,

		@Inject(DI.db)
		private db: DataSource,

		@Inject(DI.config)
		private config: Config,

		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		@Inject(DI.followingsRepository)
		private followingsRepository: FollowingsRepository,

		@Inject(DI.followRequestsRepository)
		private followRequestsRepository: FollowRequestsRepository,

		@Inject(DI.instancesRepository)
		private instancesRepository: InstancesRepository,

		private roleService: RoleService,
		private cacheService: CacheService,
		private utilityService: UtilityService,
		private userEntityService: UserEntityService,
		private idService: IdService,
		private queueService: QueueService,
		private globalEventService: GlobalEventService,
		private notificationService: NotificationService,
		private federatedInstanceService: FederatedInstanceService,
		private webhookService: UserWebhookService,
		private apRendererService: ApRendererService,
		private accountMoveService: AccountMoveService,
		private perUserFollowingChart: PerUserFollowingChart,
		private instanceChart: InstanceChart,
		private historyService: HistoryService,
	) {
	}

	onModuleInit() {
		this.userBlockingService = this.moduleRef.get('UserBlockingService');
	}

	@bindThis
	public async deliverAccept(follower: MiRemoteUser, followee: MiPartialLocalUser, requestId?: string) {
		const content = this.apRendererService.addContext(this.apRendererService.renderAccept(this.apRendererService.renderFollow(follower, followee, requestId), followee));
		this.queueService.deliver(followee, content, follower.inbox, false);
	}

	@bindThis
	public async follow(
		_follower: ThinUser,
		_followee: ThinUser,
		{ requestId, silent = false, withReplies, skipRoleCheck = false }: {
			requestId?: string,
			silent?: boolean,
			withReplies?: boolean,
			skipRoleCheck?: boolean,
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

		if (!skipRoleCheck && this.userEntityService.isLocalUser(follower)) {
			const policies = await this.roleService.getUserPolicies(follower.id);
			if (!policies.canFollow && !(await this.roleService.isAdministrator(follower))) {
				throw new IdentifiableError('4d7f6b8b-6263-42b3-b112-cc6ab0bfca4a', 'You are not allowed to follow users.');
			}
		}

		// check blocking
		const [blocking, blocked] = await Promise.all([
			this.userBlockingService.checkBlocked(follower.id, followee.id),
			this.userBlockingService.checkBlocked(followee.id, follower.id),
		]);

		if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee) && blocked) {
			// リモートフォローを受けてブロックしていた場合は、エラーにするのではなくRejectを送り返しておしまい。
			const content = this.apRendererService.addContext(this.apRendererService.renderReject(this.apRendererService.renderFollow(follower, followee, requestId), followee));
			this.queueService.deliver(followee, content, follower.inbox, false);
			return;
		} else if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee) && blocking) {
			// リモートフォローを受けてブロックされているはずの場合だったら、ブロック解除しておく。
			await this.userBlockingService.unblock(follower, followee);
		} else {
			// それ以外は単純に例外
			if (blocking) throw new IdentifiableError('710e8fb0-b8c3-4922-be49-d5d93d8e6a6e', 'blocking');
			if (blocked) throw new IdentifiableError('3338392a-f764-498d-8855-db939dcf8c48', 'blocked');
		}

		if (await this.followingsRepository.exists({
			where: {
				followerId: follower.id,
				followeeId: followee.id,
			},
		})) {
			// すでにフォロー関係が存在している場合
			if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee)) {
				if (requestId != null) {
					// 以後の Reject が最新の Follow を参照するように更新しておく
					await this.followingsRepository.update({
						followerId: follower.id,
						followeeId: followee.id,
					}, { requestId });
				}

				// リモート → ローカル: acceptを送り返しておしまい
				this.deliverAccept(follower, followee, requestId);
				return;
			}
			if (this.userEntityService.isLocalUser(follower)) {
				// ローカル → リモート/ローカル: 例外
				throw new IdentifiableError('ec3f65c0-a9d1-47d9-8791-b2e7b9dcdced', 'already following');
			}
		}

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
		if (
			followee.isLocked ||
			requiresApprovalByAccountAge ||
			(followeeProfile.carefulBot && follower.isBot) ||
			(this.userEntityService.isLocalUser(follower) && this.userEntityService.isRemoteUser(followee) && process.env.FORCE_FOLLOW_REMOTE_USER_FOR_TESTING !== 'true') ||
			(this.userEntityService.isLocalUser(followee) && this.userEntityService.isRemoteUser(follower) && this.utilityService.isSilencedHost(this.meta.silencedHosts, follower.host))
		) {
			let autoAccept = false;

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

					await this.historyService.addFollowRequestHistory(follower, followee);
					await this.historyService.addFollowRequestAcceptedHistory(follower, followee);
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
				// autoAcceptが無効かつautoRejectが有効な場合はフォローリクエストを拒否する
				if (this.userEntityService.isLocalUser(followee) && followeeProfile.autoRejectFollowRequest) {
					if (this.userEntityService.isRemoteUser(follower)) {
						// リモートからならRejectを返す
						const content = this.apRendererService.addContext(this.apRendererService.renderReject(this.apRendererService.renderFollow(follower, followee, requestId), followee));
						this.queueService.deliver(followee, content, follower.inbox, false);
					}

					// ローカルユーザーに対しては敢えてpublishUnfollowせずにお茶を濁す
					// フォローできない不具合と勘違いされたりフォローリクエストを連打される可能性があるため

					return;
				}

				await this.createFollowRequest(follower, followee, requestId, withReplies);
				return;
			}
		}

		await this.insertFollowingDoc(followee, follower, silent, withReplies, requestId ?? null);

		if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee)) {
			this.deliverAccept(follower, followee, requestId);
		}
	}

	@bindThis
	private async insertFollowingDoc(
		followee: {
			id: MiUser['id']; host: MiUser['host']; uri: MiUser['host']; inbox: MiUser['inbox']; sharedInbox: MiUser['sharedInbox']
		},
		follower: {
			id: MiUser['id']; host: MiUser['host']; uri: MiUser['host']; inbox: MiUser['inbox']; sharedInbox: MiUser['sharedInbox']
		},
		silent = false,
		withReplies?: boolean,
		requestId: string | null = null,
	): Promise<void> {
		if (follower.id === followee.id) return;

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

		if (alreadyFollowed) return;

		// 通知を作成
		if (follower.host === null) {
			const profile = await this.cacheService.userProfileCache.fetch(followee.id);

			this.notificationService.createNotification(follower.id, 'followRequestAccepted', {
				message: profile.followedMessage,
			}, followee.id);
		}

		this.globalEventService.publishInternalEvent('follow', { followerId: follower.id, followeeId: followee.id });

		const [followeeUser, followerUser] = await Promise.all([
			this.usersRepository.findOneByOrFail({ id: followee.id }),
			this.usersRepository.findOneByOrFail({ id: follower.id }),
		]);

		// Neither followee nor follower has moved.
		if (!followeeUser.movedToUri && !followerUser.movedToUri) {
			//#region Increment counts
			await Promise.all([
				this.usersRepository.increment({ id: follower.id }, 'followingCount', 1),
				this.usersRepository.increment({ id: followee.id }, 'followersCount', 1),
			]);
			//#endregion

			//#region Update instance stats
			if (this.meta.enableStatsForFederatedInstances) {
				if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee)) {
					this.federatedInstanceService.fetchOrRegister(follower.host).then(async i => {
						this.instancesRepository.increment({ id: i.id }, 'followingCount', 1);
						if (this.meta.enableChartsForFederatedInstances) {
							this.instanceChart.updateFollowing(i.host, true);
						}
					});
				} else if (this.userEntityService.isLocalUser(follower) && this.userEntityService.isRemoteUser(followee)) {
					this.federatedInstanceService.fetchOrRegister(followee.host).then(async i => {
						this.instancesRepository.increment({ id: i.id }, 'followersCount', 1);
						if (this.meta.enableChartsForFederatedInstances) {
							this.instanceChart.updateFollowers(i.host, true);
						}
					});
				}
			}
			//#endregion

			this.perUserFollowingChart.update(follower, followee, true);
		}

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

		const policies = await this.roleService.getUserPolicies(followee.id);
		// フォローバックの処理を追加
		if (this.userEntityService.isLocalUser(followee) && policies.canAutoFollowBack) {
			const followeeProfile = await this.userProfilesRepository.findOneBy({ userId: followee.id });
			if (followeeProfile?.autoFollowBack) {
				// すでにフォローしているかチェック
				const alreadyFollowing = await this.followingsRepository.exists({
					where: {
						followerId: followee.id,
						followeeId: follower.id,
					},
				});

				if (!alreadyFollowing) {
					// フォローバックは副次的な処理なので、失敗しても元のフォローは成功として扱う
					try {
						await this.follow(followee, follower, { silent: true });
					} catch (err) {
						logger.warn(`Auto follow back failed. ${followee.id} => ${follower.id}`, { err });
					}
				}
			}
		}

		const fullFollower = await this.usersRepository.findOneByOrFail({ id: follower.id });
		const fullFollowee = await this.usersRepository.findOneByOrFail({ id: followee.id });
		await this.historyService.addFollowHistory(fullFollower, fullFollowee);
	}

	@bindThis
	public async unfollow(
		follower: {
			id: MiUser['id']; host: MiUser['host']; uri: MiUser['host']; inbox: MiUser['inbox']; sharedInbox: MiUser['sharedInbox'];
		},
		followee: {
			id: MiUser['id']; host: MiUser['host']; uri: MiUser['host']; inbox: MiUser['inbox']; sharedInbox: MiUser['sharedInbox'];
		},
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

		const following = await this.followingsRepository.findOne({
			relations: {
				follower: true,
				followee: true,
			},
			where: {
				followerId: follower.id,
				followeeId: followee.id,
			},
		});

		if (following === null || !following.follower || !following.followee) {
			logger.warn('フォロー解除がリクエストされましたがフォローしていませんでした');
			return;
		}

		const deleted = await this.deleteFollowingAndDecrement(following.id, following.follower, following.followee);
		if (!deleted) {
			return;
		}

		void Promise.resolve()
			.then(() => this.cacheService.userFollowingsCache.delete(follower.id))
			.catch(err => logger.warn(`Failed to invalidate followings cache for ${follower.id}: ${err}`));

		this.publishUnfollowSideEffects(following.follower, following.followee);

		if (!silent && this.userEntityService.isLocalUser(follower)) {
			// Publish unfollow event
			this.userEntityService.pack(followee.id, follower, {
				schema: 'UserDetailedNotMe',
			}).then(async packed => {
				this.globalEventService.publishMainStream(follower.id, 'unfollow', packed);
				this.webhookService.enqueueUserWebhook(follower.id, 'unfollow', { user: packed });
			});
		}

		if (this.userEntityService.isLocalUser(follower) && this.userEntityService.isRemoteUser(followee)) {
			const content = this.apRendererService.addContext(this.apRendererService.renderUndo(this.apRendererService.renderFollow(follower as MiPartialLocalUser, followee as MiPartialRemoteUser, following.requestId ?? undefined), follower));
			this.queueService.deliver(follower, content, followee.inbox, false);
		}

		if (this.userEntityService.isLocalUser(followee) && this.userEntityService.isRemoteUser(follower)) {
			// local user has null host
			const content = this.apRendererService.addContext(this.apRendererService.renderReject(this.apRendererService.renderFollow(follower as MiPartialRemoteUser, followee as MiPartialLocalUser, following.requestId ?? undefined), followee));
			this.queueService.deliver(followee, content, follower.inbox, false);
		}

		// UnFollow
		if (!silent && this.userEntityService.isLocalUser(followee)) {
			const policies = await this.roleService.getUserPolicies(follower.id);
			if (policies.canUseUnFollowNotification) {
				// 受け取るのは followee なので、フォローを解除した follower を
				// followee 視点で梱包する。followee 自身を follower 視点で梱包すると
				// follower の非公開メモやミュート状態が followee に漏れる。
				this.userEntityService.pack(follower.id, followee, {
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
		}

		await this.historyService.addUnfollowHistory(following.follower, following.followee);
	}

	@bindThis
	private async deleteFollowingAndDecrement(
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
	private publishUnfollowSideEffects(
		follower: MiUser,
		followee: MiUser,
	): void {
		this.globalEventService.publishInternalEvent('unfollow', { followerId: follower.id, followeeId: followee.id });

		// Neither followee nor follower has moved.
		if (!follower.movedToUri && !followee.movedToUri) {
			//#region Update instance stats
			if (this.meta.enableStatsForFederatedInstances) {
				if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee)) {
					this.federatedInstanceService.fetchOrRegister(follower.host).then(async i => {
						this.instancesRepository.decrement({ id: i.id }, 'followingCount', 1);
						if (this.meta.enableChartsForFederatedInstances) {
							this.instanceChart.updateFollowing(i.host, false);
						}
					});
				} else if (this.userEntityService.isLocalUser(follower) && this.userEntityService.isRemoteUser(followee)) {
					this.federatedInstanceService.fetchOrRegister(followee.host).then(async i => {
						this.instancesRepository.decrement({ id: i.id }, 'followersCount', 1);
						if (this.meta.enableChartsForFederatedInstances) {
							this.instanceChart.updateFollowers(i.host, false);
						}
					});
				}
			}
			//#endregion

			this.perUserFollowingChart.update(follower, followee, false);
		} else {
			// TODO: adjust charts
		}
	}

	@bindThis
	public async createFollowRequest(
		follower: {
			id: MiUser['id']; host: MiUser['host']; uri: MiUser['host']; inbox: MiUser['inbox']; sharedInbox: MiUser['sharedInbox'];
		},
		followee: {
			id: MiUser['id']; host: MiUser['host']; uri: MiUser['host']; inbox: MiUser['inbox']; sharedInbox: MiUser['sharedInbox'];
		},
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

		// Remove old follow requests before creating a new one.
		await this.followRequestsRepository.delete({
			followeeId: followee.id,
			followerId: follower.id,
		});

		const followRequest = await this.followRequestsRepository.insertOne({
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

		// Publish receiveRequest event
		if (this.userEntityService.isLocalUser(followee)) {
			this.userEntityService.pack(follower.id, followee).then(packed => this.globalEventService.publishMainStream(followee.id, 'receiveFollowRequest', packed));

			this.userEntityService.pack(followee.id, followee, {
				schema: 'MeDetailed',
			}).then(packed => this.globalEventService.publishMainStream(followee.id, 'meUpdated', packed));

			// 通知を作成
			this.notificationService.createNotification(followee.id, 'receiveFollowRequest', {
			}, follower.id);
		}

		if (this.userEntityService.isLocalUser(follower) && this.userEntityService.isRemoteUser(followee)) {
			const content = this.apRendererService.addContext(this.apRendererService.renderFollow(follower as MiPartialLocalUser, followee as MiPartialRemoteUser, requestId ?? `${this.config.url}/follows/${followRequest.id}`));
			this.queueService.deliver(follower, content, followee.inbox, false);
		}

		const fullFollower = await this.usersRepository.findOneByOrFail({ id: follower.id });
		const fullFollowee = await this.usersRepository.findOneByOrFail({ id: followee.id });
		await this.historyService.addFollowRequestHistory(fullFollower, fullFollowee);
	}

	@bindThis
	public async cancelFollowRequest(
		followee: {
			id: MiUser['id']; host: MiUser['host']; uri: MiUser['host']; inbox: MiUser['inbox']
		},
		follower: {
			id: MiUser['id']; host: MiUser['host']; uri: MiUser['host']
		},
	): Promise<void> {
		const request = await this.followRequestsRepository.findOneBy({
			followeeId: followee.id,
			followerId: follower.id,
		});

		if (this.userEntityService.isRemoteUser(followee)) {
			const followActivityId = request != null ? this.apRendererService.getLocalFollowRequestActivityId(request) : undefined;
			const content = this.apRendererService.addContext(this.apRendererService.renderUndo(this.apRendererService.renderFollow(follower as MiPartialLocalUser | MiPartialRemoteUser, followee as MiPartialRemoteUser, followActivityId), follower));

			if (this.userEntityService.isLocalUser(follower)) { // 本来このチェックは不要だけどTSに怒られるので
				this.queueService.deliver(follower, content, followee.inbox, false);
			}
		}

		if (request == null) {
			// throw new IdentifiableError('17447091-ce07-46dd-b331-c1fd4f15b1e7', 'request not found');
			// 本来ならエラーを返すが、フォローリクエストの自動拒否機能の関係上、エラーを返さずに無視する
			return;
		}

		await this.followRequestsRepository.delete({
			followeeId: followee.id,
			followerId: follower.id,
		});

		this.userEntityService.pack(followee.id, followee, {
			schema: 'MeDetailed',
		}).then(packed => this.globalEventService.publishMainStream(followee.id, 'meUpdated', packed));
	}

	@bindThis
	public async acceptFollowRequest(
		followee: {
			id: MiUser['id']; host: MiUser['host']; uri: MiUser['host']; inbox: MiUser['inbox']; sharedInbox: MiUser['sharedInbox'];
		},
		follower: MiUser,
	): Promise<void> {
		const request = await this.followRequestsRepository.findOneBy({
			followeeId: followee.id,
			followerId: follower.id,
		});

		if (request == null) {
			throw new IdentifiableError('8884c2dd-5795-4ac9-b27e-6a01d38190f9', 'No follow request.');
		}

		// 後で Undo / Reject するときに元の Follow を参照できるよう、Follow アクティビティの ID を引き継ぐ
		const followActivityId = this.userEntityService.isLocalUser(follower) && this.userEntityService.isRemoteUser(followee)
			? this.apRendererService.getLocalFollowRequestActivityId(request)
			: request.requestId;

		await this.insertFollowingDoc(followee, follower, false, request.withReplies, followActivityId);

		if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee)) {
			this.deliverAccept(follower, followee as MiPartialLocalUser, request.requestId ?? undefined);
		}

		this.userEntityService.pack(followee.id, followee, {
			schema: 'MeDetailed',
		}).then(packed => this.globalEventService.publishMainStream(followee.id, 'meUpdated', packed));

		const fullFollowee = await this.usersRepository.findOneByOrFail({ id: followee.id });
		await this.historyService.addFollowRequestAcceptedHistory(follower, fullFollowee);
	}

	@bindThis
	public async acceptAllFollowRequests(
		user: Pick<MiLocalUser, 'id' | 'host' | 'uri' | 'inbox' | 'sharedInbox'>,
	): Promise<void> {
		const requests = await this.followRequestsRepository.find({
			select: { followerId: true, follower: true },
			where: { followeeId: user.id },
			relations: { follower: true },
		});
		if (requests.length === 0) {
			return;
		}

		// フォローを受ける側がリクエストを送ってきた側を既にフォローしているか確認するため、下記を取得する
		// - フォローを受ける側のユーザプロファイル
		// - フォローを送る側のユーザ情報一覧
		const profile = await this.userProfilesRepository.findOneByOrFail({ userId: user.id });
		const followed = profile.autoAcceptFollowed
			? await this.followingsRepository.find({
				select: { followeeId: true },
				where: { followerId: user.id, followeeId: In(requests.map(request => request.followerId)) },
			})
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
	public async rejectFollowRequest(user: Local, follower: Both, noSendActivity?: boolean): Promise<void> {
		// 実際に存在するフォローリクエストへの拒否だけを許可する。
		// 存在しないリクエストへの拒否でも履歴や unfollow イベントが発生し、
		// 他人の履歴に偽の記録を無制限に書き込めてしまう
		const request = await this.followRequestsRepository.findOneBy({
			followeeId: user.id,
			followerId: follower.id,
		});
		if (request == null) {
			throw new IdentifiableError('f4f6f46a-4e2c-4b7f-9c8e-2d1a3b5c7d9e', 'No follow request from that user.');
		}

		if (this.userEntityService.isRemoteUser(follower) && !noSendActivity) {
			this.deliverReject(user, follower);
		}

		await this.removeFollowRequest(user, follower);

		if (this.userEntityService.isLocalUser(follower)) {
			this.publishUnfollow(user, follower);
		}

		const fullFollower = await this.usersRepository.findOneByOrFail({ id: follower.id });
		const fullFollowee = await this.usersRepository.findOneByOrFail({ id: user.id });
		await this.historyService.addFollowRequestRejectedHistory(fullFollower, fullFollowee);
	}

	/**
	 * API following/reject
	 */
	@bindThis
	public async rejectFollow(user: Local, follower: Both): Promise<void> {
		const removed = await this.removeFollow(user, follower);
		if (!removed) return;

		if (this.userEntityService.isRemoteUser(follower)) {
			this.deliverReject(user, follower, removed.requestId);
		}

		if (this.userEntityService.isLocalUser(follower)) {
			this.publishUnfollow(user, follower);
		}
	}

	/**
	 * AP Reject/Follow
	 */
	@bindThis
	public async remoteReject(actor: Remote, follower: Local): Promise<void> {
		await this.removeFollowRequest(actor, follower);
		await this.removeFollow(actor, follower);
		this.publishUnfollow(actor, follower);
	}

	/**
	 * Remove follow request record
	 */
	@bindThis
	private async removeFollowRequest(followee: Both, follower: Both): Promise<void> {
		const request = await this.followRequestsRepository.findOneBy({
			followeeId: followee.id,
			followerId: follower.id,
		});

		if (!request) return;

		// const followeeId = followee.id;
		// const followee = await this.usersRepository.findOneByOrFail({ id: followeeId });

		// 通知を作成
		const profile = await this.cacheService.userProfileCache.fetch(followee.id);
		this.notificationService.createNotification(follower.id, 'followRequestRejected', {
			message: profile.followedMessage,
		}, followee.id);

		await this.followRequestsRepository.delete(request.id);
	}

	/**
	 * Remove follow record
	 */
	@bindThis
	private async removeFollow(followee: Both, follower: Both): Promise<MiFollowing | null> {
		const following = await this.followingsRepository.findOne({
			relations: {
				followee: true,
				follower: true,
			},
			where: {
				followeeId: followee.id,
				followerId: follower.id,
			},
		});

		if (!following || !following.followee || !following.follower) return null;

		const deleted = await this.deleteFollowingAndDecrement(following.id, following.follower, following.followee);
		if (!deleted) return null;

		this.publishUnfollowSideEffects(following.follower, following.followee);
		return following;
	}

	/**
	 * Deliver Reject to remote
	 */
	@bindThis
	private async deliverReject(followee: Local, follower: Remote, removedFollowActivityId?: string | null): Promise<void> {
		let followActivityId = removedFollowActivityId;
		if (followActivityId === undefined) {
			const [request, following] = await Promise.all([
				this.followRequestsRepository.findOneBy({
					followeeId: followee.id,
					followerId: follower.id,
				}),
				this.followingsRepository.findOneBy({
					followeeId: followee.id,
					followerId: follower.id,
				}),
			]);
			followActivityId = request?.requestId ?? following?.requestId ?? null;
		}

		const content = this.apRendererService.addContext(this.apRendererService.renderReject(this.apRendererService.renderFollow(follower, followee, followActivityId ?? undefined), followee));
		this.queueService.deliver(followee, content, follower.inbox, false);
	}

	/**
	 * Publish unfollow to local
	 */
	@bindThis
	private async publishUnfollow(followee: Both, follower: Local): Promise<void> {
		const packedFollowee = await this.userEntityService.pack(followee.id, follower, {
			schema: 'UserDetailedNotMe',
		});

		this.globalEventService.publishMainStream(follower.id, 'unfollow', packedFollowee);
		this.webhookService.enqueueUserWebhook(follower.id, 'unfollow', { user: packedFollowee });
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
