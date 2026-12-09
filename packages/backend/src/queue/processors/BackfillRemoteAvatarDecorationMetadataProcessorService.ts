/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import type { OnApplicationBootstrap } from '@nestjs/common';
import promiseLimit from 'promise-limit';
import type Logger from '@/logger.js';
import { bindThis } from '@/decorators.js';
import { AvatarDecorationService } from '@/core/AvatarDecorationService.js';
import { QueueService } from '@/core/QueueService.js';
import { UtilityService } from '@/core/UtilityService.js';
import type { MiAvatarDecoration } from '@/models/_.js';
import { QueueLoggerService } from '../QueueLoggerService.js';

const HOST_CONCURRENCY = 4;

@Injectable()
export class BackfillRemoteAvatarDecorationMetadataProcessorService implements OnApplicationBootstrap {
	private logger: Logger;

	constructor(
		private avatarDecorationService: AvatarDecorationService,
		private queueService: QueueService,
		private queueLoggerService: QueueLoggerService,
		private utilityService: UtilityService,
	) {
		this.logger = this.queueLoggerService.logger.createSubLogger('backfill-remote-avatar-decoration-metadata');
	}

	@bindThis
	public async onApplicationBootstrap(): Promise<void> {
		try {
			await this.queueService.backfillQueue.add('backfillRemoteAvatarDecorationMetadata', {}, {
				jobId: 'backfillRemoteAvatarDecorationMetadata-v1',
				attempts: 3,
				removeOnComplete: false,
				removeOnFail: false,
			});
		} catch (err) {
			this.logger.warn(`failed to enqueue remote avatar decoration metadata backfill: ${err}`);
		}
	}

	@bindThis
	public async process(): Promise<void> {
		const pending = await this.avatarDecorationService.listPendingRemoteAvatarDecorations();
		const decorationsByHost = new Map<string, MiAvatarDecoration[]>();
		for (const decoration of pending) {
			if (decoration.host == null) continue;
			const hostDecorations = decorationsByHost.get(decoration.host) ?? [];
			hostDecorations.push(decoration);
			decorationsByHost.set(decoration.host, hostDecorations);
		}

		const limit = promiseLimit<number>(HOST_CONCURRENCY);
		const failedHosts: string[] = [];
		const results = await Promise.all([...decorationsByHost.entries()]
			.filter(([host]) => this.utilityService.isFederationAllowedHost(host))
			.map(([host, decorations]) => limit(async () => {
				try {
					return await this.avatarDecorationService.syncRemoteAvatarDecorationMetadata(host, decorations);
				} catch (err) {
					this.logger.warn(`failed to backfill remote avatar decoration metadata for ${host}: ${err}`);
					failedHosts.push(host);
					return 0;
				}
			})));

		if (failedHosts.length > 0) {
			throw new Error(`failed to backfill remote avatar decoration metadata for hosts: ${failedHosts.join(', ')}`);
		}

		this.logger.succ(`remote avatar decoration metadata backfill finished: scanned=${pending.length}, updated=${results.reduce((total, count) => total + count, 0)}`);
	}
}
