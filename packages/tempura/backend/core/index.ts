/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Provider } from '@nestjs/common';
import { LlmModerationQueueService } from './LlmModerationQueueService.js';
import { LlmUsageService } from './LlmUsageService.js';
import { OpenAiCompatibleLlmService } from './OpenAiCompatibleLlmService.js';
import { IpIntelligenceService } from './IpIntelligenceService.js';
import { LoginRiskService } from './LoginRiskService.js';
import { SystemDriveFileService } from './SystemDriveFileService.js';
import { TruncateAccountService } from './TruncateAccountService.js';
import { OpenLlmModerationService } from './OpenLlmModerationService.js';
import { NoteWithdrawalService } from './NoteWithdrawalService.js';
import { ReactionStatsCacheService } from './ReactionStatsCacheService.js';
import { UserQuoteMutingService } from './UserQuoteMutingService.js';
import { UserAvatarDecorationMutingService } from './UserAvatarDecorationMutingService.js';
import { ActivityPubAccessControlService } from './ActivityPubAccessControlService.js';
import { ContactFormService } from './ContactFormService.js';
import { HistoryService } from './HistoryService.js';
import { QuoteMutingEntityService } from './entities/QuoteMutingEntityService.js';
import { AvatarDecorationMutingEntityService } from './entities/AvatarDecorationMutingEntityService.js';
import { ContactFormEntityService } from './entities/ContactFormEntityService.js';
import { LlmModerationQueueEntityService } from './entities/LlmModerationQueueEntityService.js';
import { CapCaptchaService } from '../features/captcha/CapCaptchaService.js';
import { NoteMakePrivateService } from './NoteMakePrivateService.js';

const $LlmModerationQueueService: Provider = { provide: 'LlmModerationQueueService', useExisting: LlmModerationQueueService };
const $LlmUsageService: Provider = { provide: 'LlmUsageService', useExisting: LlmUsageService };
const $OpenAiCompatibleLlmService: Provider = { provide: 'OpenAiCompatibleLlmService', useExisting: OpenAiCompatibleLlmService };
const $IpIntelligenceService: Provider = { provide: 'IpIntelligenceService', useExisting: IpIntelligenceService };
const $LoginRiskService: Provider = { provide: 'LoginRiskService', useExisting: LoginRiskService };
const $SystemDriveFileService: Provider = { provide: 'SystemDriveFileService', useExisting: SystemDriveFileService };
const $TruncateAccountService: Provider = { provide: 'TruncateAccountService', useExisting: TruncateAccountService };
const $OpenLlmModerationService: Provider = { provide: 'OpenLlmModerationService', useExisting: OpenLlmModerationService };
const $NoteWithdrawalService: Provider = { provide: 'NoteWithdrawalService', useExisting: NoteWithdrawalService };
const $ReactionStatsCacheService: Provider = { provide: 'ReactionStatsCacheService', useExisting: ReactionStatsCacheService };
const $UserQuoteMutingService: Provider = { provide: 'UserQuoteMutingService', useExisting: UserQuoteMutingService };
const $UserAvatarDecorationMutingService: Provider = { provide: 'UserAvatarDecorationMutingService', useExisting: UserAvatarDecorationMutingService };
const $ActivityPubAccessControlService: Provider = { provide: 'ActivityPubAccessControlService', useExisting: ActivityPubAccessControlService };
const $ContactFormService: Provider = { provide: 'ContactFormService', useExisting: ContactFormService };
const $HistoryService: Provider = { provide: 'HistoryService', useExisting: HistoryService };
const $QuoteMutingEntityService: Provider = { provide: 'QuoteMutingEntityService', useExisting: QuoteMutingEntityService };
const $AvatarDecorationMutingEntityService: Provider = { provide: 'AvatarDecorationMutingEntityService', useExisting: AvatarDecorationMutingEntityService };
const $ContactFormEntityService: Provider = { provide: 'ContactFormEntityService', useExisting: ContactFormEntityService };
const $LlmModerationQueueEntityService: Provider = { provide: 'LlmModerationQueueEntityService', useExisting: LlmModerationQueueEntityService };
const $CapCaptchaService: Provider = { provide: 'CapCaptchaService', useExisting: CapCaptchaService };
const $NoteMakePrivateService: Provider = { provide: 'NoteMakePrivateService', useExisting: NoteMakePrivateService };

export const tempuraCoreProviders = [
	LlmModerationQueueService,
	LlmUsageService,
	OpenAiCompatibleLlmService,
	IpIntelligenceService,
	LoginRiskService,
	SystemDriveFileService,
	TruncateAccountService,
	OpenLlmModerationService,
	NoteWithdrawalService,
	ReactionStatsCacheService,
	UserQuoteMutingService,
	UserAvatarDecorationMutingService,
	ActivityPubAccessControlService,
	ContactFormService,
	HistoryService,
	QuoteMutingEntityService,
	AvatarDecorationMutingEntityService,
	ContactFormEntityService,
	LlmModerationQueueEntityService,
	CapCaptchaService,
	NoteMakePrivateService,
	$LlmModerationQueueService,
	$LlmUsageService,
	$OpenAiCompatibleLlmService,
	$IpIntelligenceService,
	$LoginRiskService,
	$SystemDriveFileService,
	$TruncateAccountService,
	$OpenLlmModerationService,
	$NoteWithdrawalService,
	$ReactionStatsCacheService,
	$UserQuoteMutingService,
	$UserAvatarDecorationMutingService,
	$ActivityPubAccessControlService,
	$ContactFormService,
	$HistoryService,
	$QuoteMutingEntityService,
	$AvatarDecorationMutingEntityService,
	$ContactFormEntityService,
	$LlmModerationQueueEntityService,
	$CapCaptchaService,
	$NoteMakePrivateService,
];

export {
	LlmModerationQueueService,
	LlmUsageService,
	OpenAiCompatibleLlmService,
	IpIntelligenceService,
	LoginRiskService,
	SystemDriveFileService,
	TruncateAccountService,
	OpenLlmModerationService,
	NoteWithdrawalService,
	ReactionStatsCacheService,
	UserQuoteMutingService,
	UserAvatarDecorationMutingService,
	ActivityPubAccessControlService,
	ContactFormService,
	HistoryService,
	QuoteMutingEntityService,
	AvatarDecorationMutingEntityService,
	ContactFormEntityService,
	LlmModerationQueueEntityService,
	CapCaptchaService,
	NoteMakePrivateService,
};
