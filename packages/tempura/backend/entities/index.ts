/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Provider } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { DI } from '@/di-symbols.js';
import { miRepository, type MiRepository } from '@/models/_.js';
import { MiAnnouncementRole } from '../models/AnnouncementRole.js';
import { MiAvatarDecorationMuting } from '../models/AvatarDecorationMuting.js';
import { MiContactForm } from '../models/ContactForm.js';
import { MiFollowHistory } from '../models/FollowHistory.js';
import { MiFollowRequestHistory } from '../models/FollowRequestHistory.js';
import { MiLlmModerationQueue } from '../models/LlmModerationQueue.js';
import { MiLlmUsageDaily } from '../models/LlmUsageDaily.js';
import { MiMultipartUpload } from '../models/MultipartUpload.js';
import { MiQuoteMuting } from '../models/QuoteMuting.js';
import { MiUserLoginContext } from '../models/UserLoginContext.js';

export { MiAnnouncementRole };
export { MiAvatarDecorationMuting };
export { MiContactForm };
export { MiFollowHistory };
export { MiFollowRequestHistory };
export { MiLlmModerationQueue };
export { MiLlmUsageDaily };
export { MiMultipartUpload };
export { MiQuoteMuting };
export { MiUserLoginContext };

export const tempuraEntities = [
	MiAnnouncementRole,
	MiAvatarDecorationMuting,
	MiContactForm,
	MiFollowHistory,
	MiFollowRequestHistory,
	MiLlmModerationQueue,
	MiLlmUsageDaily,
	MiMultipartUpload,
	MiQuoteMuting,
	MiUserLoginContext,
];

export const tempuraRepositoryProviders: Provider[] = [
	{
		provide: DI.announcementRolesRepository,
		useFactory: (db: DataSource) => db.getRepository(MiAnnouncementRole).extend(miRepository as MiRepository<MiAnnouncementRole>),
		inject: [DI.db],
	},
	{
		provide: DI.avatarDecorationMutingsRepository,
		useFactory: (db: DataSource) => db.getRepository(MiAvatarDecorationMuting).extend(miRepository as MiRepository<MiAvatarDecorationMuting>),
		inject: [DI.db],
	},
	{
		provide: DI.contactFormsRepository,
		useFactory: (db: DataSource) => db.getRepository(MiContactForm).extend(miRepository as MiRepository<MiContactForm>),
		inject: [DI.db],
	},
	{
		provide: DI.followHistoryRepository,
		useFactory: (db: DataSource) => db.getRepository(MiFollowHistory).extend(miRepository as MiRepository<MiFollowHistory>),
		inject: [DI.db],
	},
	{
		provide: DI.followRequestHistoryRepository,
		useFactory: (db: DataSource) => db.getRepository(MiFollowRequestHistory).extend(miRepository as MiRepository<MiFollowRequestHistory>),
		inject: [DI.db],
	},
	{
		provide: DI.llmModerationQueueRepository,
		useFactory: (db: DataSource) => db.getRepository(MiLlmModerationQueue).extend(miRepository as MiRepository<MiLlmModerationQueue>),
		inject: [DI.db],
	},
	{
		provide: DI.llmUsageDailyRepository,
		useFactory: (db: DataSource) => db.getRepository(MiLlmUsageDaily).extend(miRepository as MiRepository<MiLlmUsageDaily>),
		inject: [DI.db],
	},
	{
		provide: DI.multipartUploadsRepository,
		useFactory: (db: DataSource) => db.getRepository(MiMultipartUpload).extend(miRepository as MiRepository<MiMultipartUpload>),
		inject: [DI.db],
	},
	{
		provide: DI.quoteMutingsRepository,
		useFactory: (db: DataSource) => db.getRepository(MiQuoteMuting).extend(miRepository as MiRepository<MiQuoteMuting>),
		inject: [DI.db],
	},
	{
		provide: DI.userLoginContextsRepository,
		useFactory: (db: DataSource) => db.getRepository(MiUserLoginContext).extend(miRepository as MiRepository<MiUserLoginContext>),
		inject: [DI.db],
	},
];
