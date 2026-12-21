/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { FollowingsRepository } from '@/models/_.js';
import type { MiLocalUser, MiRemoteUser, MiUser } from '@/models/User.js';
import { QueueService } from '@/core/QueueService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { bindThis } from '@/decorators.js';
import type { IActivity } from '@/core/activitypub/type.js';
import { ThinUser } from '@/queue/types.js';
import { LoggerService } from '@/core/LoggerService.js';
import { normalizeDeliveryTargets } from '@/misc/delivery-targets.js';
import type { DeliveryTargets } from '@/misc/delivery-targets.js';
import type Logger from '@/logger.js';

interface IRecipe {
	type: string;
}

interface IFollowersRecipe extends IRecipe {
	type: 'Followers';
}

interface ISelectiveFollowersRecipe extends IRecipe {
	type: 'SelectiveFollowers';
	deliveryTargets?: DeliveryTargets | null;
}

interface IDirectRecipe extends IRecipe {
	type: 'Direct';
	to: MiRemoteUser;
}

const isFollowers = (recipe: IRecipe): recipe is IFollowersRecipe =>
	recipe.type === 'Followers';

const isSelectiveFollowers = (recipe: IRecipe): recipe is ISelectiveFollowersRecipe =>
	recipe.type === 'SelectiveFollowers';

const isDirect = (recipe: IRecipe): recipe is IDirectRecipe =>
	recipe.type === 'Direct';

type FollowerInboxRow = {
	inbox: string | null;
	isShared: boolean;
};

class DeliverManager {
	private actor: ThinUser;
	private activity: IActivity | null;
	private recipes: IRecipe[] = [];
	private logger: Logger;

	/**
	 * Constructor
	 * @param userEntityService
	 * @param followingsRepository
	 * @param queueService
	 * @param actor Actor
	 * @param activity Activity to deliver
	 */
	constructor(
		private userEntityService: UserEntityService,
		private followingsRepository: FollowingsRepository,
		private queueService: QueueService,

		actor: { id: MiUser['id']; host: null; },
		activity: IActivity | null,
		logger: Logger,
	) {
		// 型で弾いてはいるが一応ローカルユーザーかチェック
		// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
		if (actor.host != null) throw new Error('actor.host must be null');

		// パフォーマンス向上のためキューに突っ込むのはidのみに絞る
		this.actor = {
			id: actor.id,
		};
		this.activity = activity;
		this.logger = logger.createSubLogger('deliver-manager');
	}

	/**
	 * Add recipe for followers deliver
	 */
	@bindThis
	public addFollowersRecipe(): void {
		const deliver: IFollowersRecipe = {
			type: 'Followers',
		};

		this.addRecipe(deliver);
	}

	/**
	 * Add recipe for selective followers deliver
	 */
	@bindThis
	public addSelectiveFollowersRecipe(deliveryTargets?: DeliveryTargets | null): void {
		const deliver: ISelectiveFollowersRecipe = {
			type: 'SelectiveFollowers',
			deliveryTargets,
		};

		this.addRecipe(deliver);
	}

	/**
	 * Add recipe for direct deliver
	 * @param to To
	 */
	@bindThis
	public addDirectRecipe(to: MiRemoteUser): void {
		const recipe: IDirectRecipe = {
			type: 'Direct',
			to,
		};

		this.addRecipe(recipe);
	}

	/**
	 * Add recipe
	 * @param recipe Recipe
	 */
	@bindThis
	public addRecipe(recipe: IRecipe): void {
		this.recipes.push(recipe);
	}

	private async fetchDistinctFollowerInboxes(deliveryTargets: DeliveryTargets | null = null): Promise<FollowerInboxRow[]> {
		if (deliveryTargets?.mode === 'include' && deliveryTargets.hosts.length === 0) return [];

		const inboxExpression = 'COALESCE("following"."followerSharedInbox", "following"."followerInbox")';
		const query = this.followingsRepository.createQueryBuilder('following')
			.select(inboxExpression, 'inbox')
			.addSelect('BOOL_OR(("following"."followerSharedInbox" IS NOT NULL))', 'isShared')
			.where('"following"."followeeId" = :followeeId', { followeeId: this.actor.id })
			.andWhere('"following"."followerHost" IS NOT NULL')
			.groupBy(inboxExpression);

		if (deliveryTargets != null && deliveryTargets.hosts.length > 0) {
			if (deliveryTargets.mode === 'include') {
				query.andWhere('"following"."followerHost" IN (:...targetHosts)', { targetHosts: deliveryTargets.hosts });
			} else {
				query.andWhere('"following"."followerHost" NOT IN (:...targetHosts)', { targetHosts: deliveryTargets.hosts });
			}
		}

		return await query.getRawMany<FollowerInboxRow>();
	}

	private addFollowerInboxes(followers: FollowerInboxRow[], inboxes: Map<string, boolean>): void {
		for (const following of followers) {
			if (following.inbox === null) {
				this.logger.warn('inbox is null, skipping delivery', {
					actorId: this.actor.id,
				});
				continue;
			}
			inboxes.set(following.inbox, following.isShared);
		}
	}

	/**
	 * Execute delivers
	 */
	@bindThis
	public async execute(): Promise<void> {
		// The value flags whether it is shared or not.
		// key: inbox URL, value: whether it is sharedInbox
		const inboxes = new Map<string, boolean>();

		// build inbox list
		// Process follower recipes first to avoid duplication when processing direct recipes later.
		// SelectiveFollowers takes priority over general Followers
		if (this.recipes.some(r => isSelectiveFollowers(r))) {
			const recipe = this.recipes.find(r => isSelectiveFollowers(r)) as ISelectiveFollowersRecipe;
			const deliveryTargets = normalizeDeliveryTargets(recipe.deliveryTargets);
			const followers = await this.fetchDistinctFollowerInboxes(deliveryTargets);
			this.addFollowerInboxes(followers, inboxes);
		} else if (this.recipes.some(r => isFollowers(r))) {
			const followers = await this.fetchDistinctFollowerInboxes();
			this.addFollowerInboxes(followers, inboxes);
		}

		for (const recipe of this.recipes.filter(isDirect)) {
			// check that shared inbox has not been added yet
			if (recipe.to.sharedInbox !== null && inboxes.has(recipe.to.sharedInbox)) continue;

			// check that they actually have an inbox
			if (recipe.to.inbox === null) continue;

			inboxes.set(recipe.to.inbox, false);
		}

		// deliver
		await this.queueService.deliverMany(this.actor, this.activity, inboxes);
	}
}

@Injectable()
export class ApDeliverManagerService {
	private logger: Logger;

	constructor(
		@Inject(DI.followingsRepository)
		private followingsRepository: FollowingsRepository,

		private userEntityService: UserEntityService,
		private queueService: QueueService,
		private loggerService: LoggerService,
	) {
		this.logger = this.loggerService.getLogger('ap-deliver-manager', 'blue');
	}

	/**
	 * Deliver activity to followers
	 * @param actor
	 * @param activity Activity
	 */
	@bindThis
	public async deliverToFollowers(actor: { id: MiLocalUser['id']; host: null; }, activity: IActivity): Promise<void> {
		const manager = new DeliverManager(
			this.userEntityService,
			this.followingsRepository,
			this.queueService,
			actor,
			activity,
			this.logger,
		);
		manager.addFollowersRecipe();
		await manager.execute();
	}

	/**
	 * Deliver activity to user
	 * @param actor
	 * @param activity Activity
	 * @param to Target user
	 */
	@bindThis
	public async deliverToUser(actor: { id: MiLocalUser['id']; host: null; }, activity: IActivity, to: MiRemoteUser): Promise<void> {
		const manager = new DeliverManager(
			this.userEntityService,
			this.followingsRepository,
			this.queueService,
			actor,
			activity,
			this.logger,
		);
		manager.addDirectRecipe(to);
		await manager.execute();
	}

	/**
	 * Deliver activity to users
	 * @param actor
	 * @param activity Activity
	 * @param targets Target users
	 */
	@bindThis
	public async deliverToUsers(actor: { id: MiLocalUser['id']; host: null; }, activity: IActivity, targets: MiRemoteUser[]): Promise<void> {
		const manager = new DeliverManager(
			this.userEntityService,
			this.followingsRepository,
			this.queueService,
			actor,
			activity,
			this.logger,
		);
		for (const to of targets) manager.addDirectRecipe(to);
		await manager.execute();
	}

	@bindThis
	public createDeliverManager(actor: { id: MiUser['id']; host: null; }, activity: IActivity | null): DeliverManager {
		return new DeliverManager(
			this.userEntityService,
			this.followingsRepository,
			this.queueService,

			actor,
			activity,
			this.logger,
		);
	}
}
