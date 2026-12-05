/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { TempuraQueueProcessorService } from './TempuraQueueProcessorService.js';
import { TruncateAccountProcessorService } from './processors/TruncateAccountProcessorService.js';
import { MakePrivateManyProcessorService } from './processors/MakePrivateManyProcessorService.js';
import { CleanExpiredRemoteFilesProcessorService } from './processors/CleanExpiredRemoteFilesProcessorService.js';
import { ReDownloadRemoteFileProcessorService } from './processors/ReDownloadRemoteFileProcessorService.js';
import { ScheduledNoteDeleteProcessorService } from './processors/ScheduledNoteDeleteProcessorService.js';
import { CleanExpiredMultipartUploadsProcessorService } from './processors/CleanExpiredMultipartUploadsProcessorService.js';
import { CleanFollowHistoryProcessorService } from './processors/CleanFollowHistoryProcessorService.js';
import { UpdateIpIntelligenceProcessorService } from './processors/UpdateIpIntelligenceProcessorService.js';

export const tempuraQueueProviders = [
	TempuraQueueProcessorService,
	TruncateAccountProcessorService,
	MakePrivateManyProcessorService,
	CleanExpiredRemoteFilesProcessorService,
	ReDownloadRemoteFileProcessorService,
	ScheduledNoteDeleteProcessorService,
	CleanExpiredMultipartUploadsProcessorService,
	CleanFollowHistoryProcessorService,
	UpdateIpIntelligenceProcessorService,
];

export { TempuraQueueProcessorService };
