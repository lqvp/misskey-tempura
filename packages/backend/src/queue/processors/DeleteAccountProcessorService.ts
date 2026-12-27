/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { In, MoreThan } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { DriveFilesRepository, FollowingsRepository, ModerationLogsRepository, NotesRepository, PagesRepository, UserProfilesRepository, UsersRepository } from '@/models/_.js';
import type Logger from '@/logger.js';
import { DriveService } from '@/core/DriveService.js';
import type { MiDriveFile } from '@/models/DriveFile.js';
import type { MiFollowing } from '@/models/Following.js';
import type { MiNote } from '@/models/Note.js';
import { EmailService } from '@/core/email/EmailService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { bindThis } from '@/decorators.js';
import { SearchService } from '@/core/SearchService.js';
import { SystemAccountService } from '@/core/SystemAccountService.js';
import { PageService } from '@/core/PageService.js';
import { UserFollowingService } from '@/core/UserFollowingService.js';
import { LlmJobService } from '@/core/LlmJobService.js';
import { QueueLoggerService } from '../QueueLoggerService.js';
import type * as Bull from 'bullmq';
import type { DbUserDeleteJobData } from '../types.js';

const UNFOLLOW_CONCURRENCY = 8;

async function mapWithConcurrency<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
	let cursor = 0;
	const worker = async (): Promise<void> => {
		while (true) {
			const i = cursor++;
			if (i >= items.length) return;
			await fn(items[i]);
		}
	};
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
}

@Injectable()
export class DeleteAccountProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,

		@Inject(DI.driveFilesRepository)
		private driveFilesRepository: DriveFilesRepository,

		@Inject(DI.pagesRepository)
		private pagesRepository: PagesRepository,

		@Inject(DI.moderationLogsRepository)
		private moderationLogsRepository: ModerationLogsRepository,

		@Inject(DI.followingsRepository)
		private followingsRepository: FollowingsRepository,

		private driveService: DriveService,
		private pageService: PageService,
		private emailService: EmailService,
		private queueLoggerService: QueueLoggerService,
		private searchService: SearchService,
		private systemAccountService: SystemAccountService,
		private userFollowingService: UserFollowingService,
		private globalEventService: GlobalEventService,
		private llmJobService: LlmJobService,
	) {
		this.logger = this.queueLoggerService.logger.createSubLogger('delete-account');
	}

	@bindThis
	public async process(job: Bull.Job<DbUserDeleteJobData>): Promise<string | void> {
		this.logger.info(`Deleting account of ${job.data.user.id} ...`);

		const user = await this.usersRepository.findOneBy({ id: job.data.user.id });
		if (user == null) {
			return;
		}

		await this.llmJobService.deleteUserJobs(user.id);
		this.logger.succ('All of LLM jobs deleted');

		{ // Unfollow all
			let cursor: MiFollowing['id'] | null = null;

			while (true) {
				const relations = await this.followingsRepository.find({
					where: {
						followerId: user.id,
						...(cursor ? { id: MoreThan(cursor) } : {}),
					},
					take: 50,
					order: {
						id: 'ASC',
					},
				});

				if (relations.length === 0) break;
				cursor = relations.at(-1)?.id ?? null;

				const followees = await this.usersRepository.find({
					where: { id: In(relations.map(relation => relation.followeeId)) },
					select: {
						id: true,
						host: true,
						uri: true,
						inbox: true,
						sharedInbox: true,
					},
				});
				const followeesMap = new Map(followees.map(followee => [followee.id, followee]));
				const errors: unknown[] = [];

				await mapWithConcurrency(relations, UNFOLLOW_CONCURRENCY, async relation => {
					const followee = followeesMap.get(relation.followeeId);
					if (followee == null) return;
					await this.userFollowingService.unfollow(user, followee, true, true).catch(error => {
						this.logger.warn(`Failed to unfollow ${relation.followeeId}: ${error}`);
						errors.push(error);
					});
				});

				if (errors.length > 0) {
					throw new Error(`Failed to unfollow ${errors.length} relation(s)`);
				}
			}

			this.logger.succ('All of following deleted');
		}

		{ // Unfollowed by all
			let cursor: MiFollowing['id'] | null = null;

			while (true) {
				const relations = await this.followingsRepository.find({
					where: {
						followeeId: user.id,
						...(cursor ? { id: MoreThan(cursor) } : {}),
					},
					take: 50,
					order: {
						id: 'ASC',
					},
				});

				if (relations.length === 0) break;
				cursor = relations.at(-1)?.id ?? null;

				const followers = await this.usersRepository.find({
					where: { id: In(relations.map(relation => relation.followerId)) },
					select: {
						id: true,
						host: true,
						uri: true,
						inbox: true,
						sharedInbox: true,
					},
				});
				const followersMap = new Map(followers.map(follower => [follower.id, follower]));
				const errors: unknown[] = [];

				await mapWithConcurrency(relations, UNFOLLOW_CONCURRENCY, async relation => {
					const follower = followersMap.get(relation.followerId);
					if (follower == null) return;
					await this.userFollowingService.unfollow(follower, user, true, true).catch(error => {
						this.logger.warn(`Failed to remove follower ${relation.followerId}: ${error}`);
						errors.push(error);
					});
				});

				if (errors.length > 0) {
					throw new Error(`Failed to remove ${errors.length} follower(s)`);
				}
			}

			this.logger.succ('All of followers deleted');
		}

		{ // Delete notes
			let cursor: MiNote['id'] | null = null;

			while (true) {
				const notes = await this.notesRepository.find({
					where: {
						userId: user.id,
						...(cursor ? { id: MoreThan(cursor) } : {}),
					},
					take: 100,
					order: {
						id: 1,
					},
				}) as MiNote[];

				if (notes.length === 0) {
					break;
				}

				cursor = notes.at(-1)?.id ?? null;

				await this.notesRepository.delete(notes.map(note => note.id));

				for (const note of notes) {
					await this.searchService.unindexNote(note);
				}
			}

			this.logger.succ('All of notes deleted');
		}

		{ // Delete files
			let cursor: MiDriveFile['id'] | null = null;

			while (true) {
				const files = await this.driveFilesRepository.find({
					where: {
						userId: user.id,
						...(cursor ? { id: MoreThan(cursor) } : {}),
					},
					take: 10,
					order: {
						id: 1,
					},
				}) as MiDriveFile[];

				if (files.length === 0) {
					break;
				}

				cursor = files.at(-1)?.id ?? null;

				for (const file of files) {
					await this.driveService.deleteFileSync(file);
				}
			}

			this.logger.succ('All of files deleted');
		}

		{
			// delete pages. Necessary for decrementing pageCount of notes.
			while (true) {
				const pages = await this.pagesRepository.find({
					where: {
						userId: user.id,
					},
					take: 100,
					order: {
						id: 1,
					},
				});

				if (pages.length === 0) {
					break;
				}
				for (const page of pages) {
					await this.pageService.delete(user, page.id);
				}
			}
		}

		{ // Send email notification
			const profile = await this.userProfilesRepository.findOneByOrFail({ userId: user.id });
			if (profile.email && profile.emailVerified) {
				this.emailService.sendEmail(profile.email, 'Account deleted',
					'Your account has been deleted.',
					'Your account has been deleted.');
			}
		}

		// soft指定されている場合は物理削除しない
		if (job.data.soft) {
		// nop
		} else {
			const systemActor = await this.systemAccountService.fetch('actor');
			if (systemActor.id !== user.id) {
				const originalModerator = JSON.stringify({
					originalModeratorId: user.id,
					originalModeratorUsername: user.username,
					originalModeratorHost: user.host,
				});
				await this.moderationLogsRepository.query(
					'UPDATE "moderation_log" SET "userId" = $1, "info" = "info" || $2::jsonb WHERE "userId" = $3',
					[systemActor.id, originalModerator, user.id],
				);
			}
			await this.usersRepository.delete(job.data.user.id);

			// 物理削除後にキャッシュを無効化し、isDeleted=trueの古いユーザー情報が
			// uriPersonCache等に残って後続アクティビティの再解決を妨げないようにする
			this.globalEventService.publishInternalEvent('userChangeDeletedState', { id: user.id, isDeleted: true });
		}

		return 'Account deleted';
	}
}
