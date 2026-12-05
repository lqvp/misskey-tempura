/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Scope } from '@nestjs/common';
import { isInstanceBlocked, isInstanceMuted, isUserFromBlockedInstance, isUserFromMutedInstance } from '@/misc/is-instance-muted.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { bindThis } from '@/decorators.js';
import type { JsonObject } from '@/misc/json-value.js';
import type { MainEventTypes, EventTypesToEventPayload } from '@/core/GlobalEventService.js';
import Channel, { type ChannelRequest } from '@/server/api/stream/channel.js';
import { REQUEST } from '@nestjs/core';

@Injectable({ scope: Scope.TRANSIENT })
export class MainChannel extends Channel {
	public readonly chName = 'main';
	public static shouldShare = true;
	public static requireCredential = true as const;
	public static kind = 'read:account';

	constructor(
		@Inject(REQUEST)
		request: ChannelRequest,

		private noteEntityService: NoteEntityService,
	) {
		super(request);
	}

	@bindThis
	public async init(params: JsonObject): Promise<boolean> {
		if (!this.user) return false;

		this.subscriber.on(`mainStream:${this.user.id}`, this.onData);
		return true;
	}

	@bindThis
	private async onData(data: EventTypesToEventPayload<MainEventTypes>) {
		// data は同じユーザーの他の接続とも共有しているので、書き換えずに送る内容を作る
		let body: typeof data.body = data.body;
		switch (data.type) {
			case 'notification': {
				// Ignore notifications from instances the user has muted
				if (isUserFromMutedInstance(data.body, this.userMutedInstances)) return;
				if (isUserFromBlockedInstance(data.body, this.userBlockedInstances)) return;
				if (data.body.userId && this.userIdsWhoMeMuting.has(data.body.userId)) return;

				if (data.body.note && data.body.note.isHidden) {
					const note = await this.noteEntityService.pack(data.body.note.id, this.user, {
						detail: true,
					});
					body = { ...data.body, note };
				}
				break;
			}
			case 'mention': {
				if (isInstanceMuted(data.body, this.userMutedInstances)) return;
				if (isInstanceBlocked(data.body, this.userBlockedInstances)) return;
				if (!this.isNoteVisibleForMe(data.body)) return;
				if (this.isNoteMutedOrBlocked(data.body)) return;
				if (data.body.isHidden) {
					const note = await this.noteEntityService.pack(data.body.id, this.user, {
						detail: true,
					});
					body = note;
				}
				break;
			}
		}

		this.send(data.type, body);
	}

	@bindThis
	public dispose() {
		this.subscriber.off(`mainStream:${this.user?.id}`, this.onData);
	}
}
