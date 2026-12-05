/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import * as Bull from 'bullmq';
import { TruncateAccountProcessorService } from './processors/TruncateAccountProcessorService.js';
import { MakePrivateManyProcessorService } from './processors/MakePrivateManyProcessorService.js';
import { CleanExpiredRemoteFilesProcessorService } from './processors/CleanExpiredRemoteFilesProcessorService.js';
import { ReDownloadRemoteFileProcessorService } from './processors/ReDownloadRemoteFileProcessorService.js';
import { ScheduledNoteDeleteProcessorService } from './processors/ScheduledNoteDeleteProcessorService.js';
import { CleanExpiredMultipartUploadsProcessorService } from './processors/CleanExpiredMultipartUploadsProcessorService.js';
import { CleanFollowHistoryProcessorService } from './processors/CleanFollowHistoryProcessorService.js';
import { UpdateIpIntelligenceProcessorService } from './processors/UpdateIpIntelligenceProcessorService.js';

@Injectable()
export class TempuraQueueProcessorService {
	constructor(
		private truncateAccountProcessorService: TruncateAccountProcessorService,
		private makePrivateManyProcessorService: MakePrivateManyProcessorService,
		private cleanExpiredRemoteFilesProcessorService: CleanExpiredRemoteFilesProcessorService,
		private reDownloadRemoteFileProcessorService: ReDownloadRemoteFileProcessorService,
		private scheduledNoteDeleteProcessorService: ScheduledNoteDeleteProcessorService,
		private cleanExpiredMultipartUploadsProcessorService: CleanExpiredMultipartUploadsProcessorService,
		private cleanFollowHistoryProcessorService: CleanFollowHistoryProcessorService,
		private updateIpIntelligenceProcessorService: UpdateIpIntelligenceProcessorService,
	) {}

	public processSystemJob(job: Bull.Job): Promise<unknown> | undefined {
		switch (job.name) {
			case 'CleanExpiredRemoteFiles': return this.cleanExpiredRemoteFilesProcessorService.process();
			case 'cleanExpiredMultipartUploads': return this.cleanExpiredMultipartUploadsProcessorService.process();
			case 'updateIpIntelligence': return this.updateIpIntelligenceProcessorService.process();
			case 'cleanFollowHistory': return this.cleanFollowHistoryProcessorService.process();
			default: return undefined;
		}
	}

	public processDbJob(job: Bull.Job): Promise<unknown> | undefined {
		switch (job.name) {
			case 'truncateAccount': return this.truncateAccountProcessorService.process(job);
			case 'makePrivateMany': return this.makePrivateManyProcessorService.process(job);
			default: return undefined;
		}
	}

	public processObjectStorageJob(job: Bull.Job): Promise<unknown> | undefined {
		switch (job.name) {
			case 'CleanExpiredRemoteFiles': return this.cleanExpiredRemoteFilesProcessorService.process();
			case 'ReDownloadRemoteFile': return this.reDownloadRemoteFileProcessorService.process(job);
			default: return undefined;
		}
	}

	public processScheduledNoteDeleteJob(job: Bull.Job): Promise<void> {
		return this.scheduledNoteDeleteProcessorService.process(job);
	}
}
