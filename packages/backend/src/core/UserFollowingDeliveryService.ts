/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import type { MiFollowRequest } from '@/models/_.js';
import type { MiPartialLocalUser, MiPartialRemoteUser, MiRemoteUser } from '@/models/User.js';
import { QueueService } from '@/core/QueueService.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { bindThis } from '@/decorators.js';
import { UserFollowingStateService } from '@/core/UserFollowingStateService.js';
import type { FollowLocalUser, FollowRemoteUser, FollowUserShape } from '@/core/UserFollowingTypes.js';

@Injectable()
export class UserFollowingDeliveryService {
	constructor(
		private queueService: QueueService,
		private apRendererService: ApRendererService,
		private userFollowingStateService: UserFollowingStateService,
	) {
	}

	@bindThis
	public async deliverAccept(follower: MiRemoteUser, followee: MiPartialLocalUser, requestId?: string): Promise<void> {
		const content = this.apRendererService.addContext(this.apRendererService.renderAccept(this.apRendererService.renderFollow(follower, followee, requestId), followee));
		this.queueService.deliver(followee, content, follower.inbox, false);
	}

	/**
	 * 既知の Follow アクティビティ ID に対する Reject を配送する。
	 */
	@bindThis
	public deliverRejectForFollowActivity(followee: FollowLocalUser, follower: FollowRemoteUser, followActivityId?: string | null): void {
		const content = this.apRendererService.addContext(this.apRendererService.renderReject(
			this.apRendererService.renderFollow(follower as MiPartialRemoteUser, followee as MiPartialLocalUser, followActivityId ?? undefined),
			followee as MiPartialLocalUser,
		));
		this.queueService.deliver(followee, content, follower.inbox, false);
	}

	/**
	 * 削除済み・削除予定の follow / follow request から Follow アクティビティ ID を解決して Reject を配送する。
	 */
	@bindThis
	public async deliverRejectForStoredFollow(followee: FollowLocalUser, follower: FollowRemoteUser, removedFollowActivityId?: string | null): Promise<void> {
		let followActivityId = removedFollowActivityId;
		if (followActivityId === undefined) {
			followActivityId = await this.userFollowingStateService.resolveFollowActivityId(followee.id, follower.id);
		}

		this.deliverRejectForFollowActivity(followee, follower, followActivityId);
	}

	@bindThis
	public deliverUndoFollow(follower: FollowUserShape, followee: FollowUserShape, followActivityId?: string | null): void {
		const content = this.apRendererService.addContext(this.apRendererService.renderUndo(
			this.apRendererService.renderFollow(follower as MiPartialLocalUser | MiPartialRemoteUser, followee as MiPartialLocalUser | MiPartialRemoteUser, followActivityId ?? undefined),
			follower as MiPartialLocalUser | MiPartialRemoteUser,
		));
		this.queueService.deliver(follower, content, followee.inbox ?? null, false);
	}

	@bindThis
	public deliverFollowRequest(follower: FollowUserShape, followee: FollowUserShape, followRequest: MiFollowRequest): void {
		const content = this.apRendererService.addContext(this.apRendererService.renderFollow(
			follower as MiPartialLocalUser,
			followee as MiPartialRemoteUser,
			this.apRendererService.getLocalFollowRequestActivityId(followRequest),
		));
		this.queueService.deliver(follower, content, followee.inbox ?? null, false);
	}

	@bindThis
	public getLocalFollowRequestActivityId(request: Pick<MiFollowRequest, 'id' | 'requestId'>): string {
		return this.apRendererService.getLocalFollowRequestActivityId(request);
	}
}
