/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Scope } from '@nestjs/common';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { bindThis } from '@/decorators.js';
import { NoteStreamingHidingService } from '@/server/api/stream/NoteStreamingHidingService.js';
import { DI } from '@/di-symbols.js';
import type { RelaysRepository } from '@/models/_.js';
import type { GlobalEvents } from '@/core/GlobalEventService.js';
import type { JsonObject } from '@/misc/json-value.js';
import Channel, { type ChannelRequest } from '@/server/api/stream/channel.js';
import { REQUEST } from '@nestjs/core';

@Injectable({ scope: Scope.TRANSIENT })
export class RelayTimelineChannel extends Channel {
	public readonly chName = 'relayTimeline';
	public static shouldShare = false;
	public static requireCredential = true as const;
	public static kind = 'read:account';
	private relayId: string;

	constructor(
		@Inject(REQUEST)
		request: ChannelRequest,

		@Inject(DI.relaysRepository)
		private relaysRepository: RelaysRepository,

		private noteEntityService: NoteEntityService,
		private noteStreamingHidingService: NoteStreamingHidingService,
	) {
		super(request);
	}

	@bindThis
	public async init(params: JsonObject) {
		if (typeof params.relayId !== 'string') return false;
		this.relayId = params.relayId;

		if (!await this.isAvailable()) return false;

		this.subscriber.on(`relayTimelineStream:${this.relayId}`, this.onEvent);
		return true;
	}

	@bindThis
	private async isAvailable() {
		return await this.relaysRepository.exists({
			where: { id: this.relayId, status: 'accepted' },
		});
	}

	@bindThis
	private async onEvent(data: GlobalEvents['relayTimeline']['payload']) {
		if (!await this.isAvailable()) return;

		if (data.type === 'note') {
			let note = data.body;

			if (!this.isNoteVisibleForMe(note)) return;
			if (this.isNoteMutedOrBlocked(note)) return;

			const filtered = await this.noteStreamingHidingService.filter(note, this.user?.id ?? null);
			if (!filtered) return;
			note = filtered;

			this.send('note', await this.noteEntityService.withMyRenoteReaction(note, this.user?.id ?? null));
		} else {
			this.send(data.type, data.body);
		}
	}

	@bindThis
	public dispose() {
		this.subscriber.off(`relayTimelineStream:${this.relayId}`, this.onEvent);
	}
}
