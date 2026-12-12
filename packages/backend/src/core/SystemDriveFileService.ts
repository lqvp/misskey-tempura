/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { Brackets, In, IsNull, MoreThan } from 'typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type {
	AdsRepository,
	AnnouncementsRepository,
	AvatarDecorationsRepository,
	ChannelsRepository,
	ChatMessagesRepository,
	DriveFilesRepository,
	EmojisRepository,
	GalleryPostsRepository,
	MetasRepository,
	NoteDraftsRepository,
	NotesRepository,
	PagesRepository,
	RolesRepository,
	UsersRepository,
} from '@/models/_.js';
import { MiDriveFile } from '@/models/DriveFile.js';
import { DriveService } from '@/core/DriveService.js';
import { InternalStorageService } from '@/core/InternalStorageService.js';
import { bindThis } from '@/decorators.js';
import Logger from '@/logger.js';
import { LoggerService } from './LoggerService.js';

export type EnsureSystemDriveFileArgs = {
	fileId?: MiDriveFile['id'] | null;
	url?: string | null;
	uri?: string | null;
	sensitive?: boolean;
};

export type EnsureSystemDriveFileResult = {
	file: MiDriveFile;
	created: boolean;
	reused: boolean;
	leaseToken?: string;
};

const metaImageUrlKeys = [
	'mascotImageUrl',
	'bannerUrl',
	'backgroundImageUrl',
	'logoImageUrl',
	'iconUrl',
	'app192IconUrl',
	'app512IconUrl',
	'serverErrorImageUrl',
	'notFoundImageUrl',
	'infoImageUrl',
	'longIconUrl',
	'youBlockedImageUrl',
	'hanaModeIcon',
	'hanaModeBackground',
	'customCursorUrl',
	'customCursorPointerUrl',
	'customCursorTextUrl',
	'customCursorProgressUrl',
	'customCursorWaitUrl',
] as const;

@Injectable()
export class SystemDriveFileService {
	private readonly logger: Logger;

	constructor(
		@Inject(DI.driveFilesRepository)
		private driveFilesRepository: DriveFilesRepository,
		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,
		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,
		@Inject(DI.noteDraftsRepository)
		private noteDraftsRepository: NoteDraftsRepository,
		@Inject(DI.galleryPostsRepository)
		private galleryPostsRepository: GalleryPostsRepository,
		@Inject(DI.pagesRepository)
		private pagesRepository: PagesRepository,
		@Inject(DI.channelsRepository)
		private channelsRepository: ChannelsRepository,
		@Inject(DI.chatMessagesRepository)
		private chatMessagesRepository: ChatMessagesRepository,
		@Inject(DI.emojisRepository)
		private emojisRepository: EmojisRepository,
		@Inject(DI.avatarDecorationsRepository)
		private avatarDecorationsRepository: AvatarDecorationsRepository,
		@Inject(DI.rolesRepository)
		private rolesRepository: RolesRepository,
		@Inject(DI.adsRepository)
		private adsRepository: AdsRepository,
		@Inject(DI.announcementsRepository)
		private announcementsRepository: AnnouncementsRepository,
		@Inject(DI.metasRepository)
		private metasRepository: MetasRepository,
		@Inject(DI.redisForPub)
		private redisForPub: Redis.Redis,
		@Inject(DI.db)
		private db: DataSource,

		private driveService: DriveService,
		private internalStorageService: InternalStorageService,
		loggerService: LoggerService,
	) {
		this.logger = loggerService.getLogger('systemDriveFileService');
	}

	private async withMasterManager<T>(callback: (manager: EntityManager) => Promise<T>): Promise<T> {
		const queryRunner = this.db.createQueryRunner('master');
		try {
			return await callback(queryRunner.manager);
		} finally {
			await queryRunner.release();
		}
	}

	private urlMatchWhere(alias: string, url: string) {
		return new Brackets(qb => {
			qb.where(`${alias}.url = :url`, { url })
				.orWhere(`${alias}.webpublicUrl = :url`, { url })
				.orWhere(`${alias}.thumbnailUrl = :url`, { url });
		});
	}

	@bindThis
	private async findReusableSystemFileByUrl(url: string): Promise<MiDriveFile | null> {
		return await this.withMasterManager(manager => manager.getRepository(MiDriveFile)
			.createQueryBuilder('file')
			.where('file.userId IS NULL')
			.andWhere('file.isLink = FALSE')
			.andWhere(this.urlMatchWhere('file', url))
			.orderBy('file.id', 'DESC')
			.getOne());
	}

	@bindThis
	private async findSourceFile(args: EnsureSystemDriveFileArgs): Promise<MiDriveFile | null> {
		if (args.fileId != null) {
			return await this.withMasterManager(manager =>
				manager.getRepository(MiDriveFile).findOneBy({ id: args.fileId! }),
			);
		}
		if (args.url == null) return null;

		return await this.withMasterManager(manager => manager.getRepository(MiDriveFile)
			.createQueryBuilder('file')
			.where(this.urlMatchWhere('file', args.url!))
			.orderBy('file.id', 'DESC')
			.getOne());
	}

	@bindThis
	private isReusableSystemFile(file: MiDriveFile | null): boolean {
		return file != null && file.userId == null && !file.isLink;
	}

	private lockKey(fileId: MiDriveFile['id']): string {
		return `systemDriveFile:lock:${fileId}`;
	}

	private reuseLeaseKey(fileId: MiDriveFile['id']): string {
		return `systemDriveFile:reuse:${fileId}`;
	}

	private async acquireFileLock(fileId: MiDriveFile['id']): Promise<(() => Promise<void>) | null> {
		const token = randomUUID();
		const key = this.lockKey(fileId);

		for (let attempt = 0; attempt < 20; attempt++) {
			const acquired = await this.redisForPub.set(key, token, 'PX', 30000, 'NX');
			if (acquired === 'OK') {
				const renewal = setInterval(() => {
					this.redisForPub.eval(
						'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("pexpire", KEYS[1], ARGV[2]) else return 0 end',
						1,
						key,
						token,
						30000,
					).catch(() => {});
				}, 10000);
				renewal.unref();

				return async () => {
					clearInterval(renewal);
					await this.redisForPub.eval(
						'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end',
						1,
						key,
						token,
					);
				};
			}
			await new Promise(resolve => setTimeout(resolve, 50));
		}

		return null;
	}

	private async acquireReuseLease(fileId: MiDriveFile['id']): Promise<string> {
		const leaseToken = randomUUID();
		// HSET と期限更新を同じ Lua に入れ、期限切れと再利用の間に保護が抜けないようにする。
		await this.redisForPub.eval(
			'redis.call("hset", KEYS[1], ARGV[1], "1"); redis.call("pexpire", KEYS[1], ARGV[2]); return 1',
			1,
			this.reuseLeaseKey(fileId),
			leaseToken,
			60000,
		);
		return leaseToken;
	}

	private async markReusableSystemFile(file: MiDriveFile): Promise<{ file: MiDriveFile; leaseToken: string } | null> {
		const unlock = await this.acquireFileLock(file.id);
		if (unlock == null) return null;

		try {
			const current = await this.withMasterManager(manager =>
				manager.getRepository(MiDriveFile).findOneBy({ id: file.id }),
			);
			if (current == null || !this.isReusableSystemFile(current)) return null;

			return { file: current, leaseToken: await this.acquireReuseLease(file.id) };
		} finally {
			await unlock();
		}
	}

	@bindThis
	private async copyFileOnce(sourceFile: MiDriveFile | null, url: string, args: EnsureSystemDriveFileArgs): Promise<MiDriveFile> {
		// 原本の直接コピーは原本の URL が指定されたときだけにする。
		// webpublic/thumbnail の URL から原本 (EXIF を含む) へ到達できると、
		// 公開用画像しか見せない設計を迂回されてしまう。
		// 公開用 URL が指定された場合はその URL からダウンロードし直す
		if (sourceFile?.storedInternal && sourceFile.accessKey != null && url === sourceFile.url) {
			const sourcePath = this.internalStorageService.resolvePath(sourceFile.accessKey);
			if (fs.existsSync(sourcePath)) {
				try {
					return await this.driveService.addFile({
						user: null,
						path: sourcePath,
						name: sourceFile.name,
						force: true,
						uri: args.uri ?? sourceFile.uri,
						sensitive: args.sensitive ?? sourceFile.isSensitive,
					});
				} catch (err) {
					this.logger.warn('Failed to copy internal drive file directly; falling back to URL download', {
						error: err instanceof Error ? err.message : String(err),
						fileId: sourceFile.id,
					});
				}
			}
		}

		return await this.driveService.uploadFromUrl({
			url,
			user: null,
			force: true,
			uri: args.uri ?? sourceFile?.uri ?? null,
			sensitive: args.sensitive ?? sourceFile?.isSensitive ?? false,
		});
	}

	@bindThis
	private async copyFileWithRetry(sourceFile: MiDriveFile | null, url: string, args: EnsureSystemDriveFileArgs): Promise<MiDriveFile> {
		const maxRetryCount = 3;
		const errors: string[] = [];

		for (let retryCount = 1; retryCount <= maxRetryCount; retryCount++) {
			try {
				return await this.copyFileOnce(sourceFile, url, args);
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				errors.push(message);
				this.logger.warn(`Failed to create system drive file (attempt ${retryCount}/${maxRetryCount})`, {
					error: message,
					url,
				});
				if (retryCount >= maxRetryCount) break;
				await new Promise(resolve => setTimeout(resolve, 1000 * retryCount));
			}
		}

		throw new Error(`Failed to create system drive file after ${maxRetryCount} attempts: ${errors.join('; ')}`);
	}

	/**
	 * システム資産用の ownerless DriveFile を1つだけ用意する。
	 * ユーザー所有の元ファイルは削除しない。既に ownerless の実ファイルなら再利用する。
	 */
	@bindThis
	public async ensureSystemFile(args: EnsureSystemDriveFileArgs): Promise<EnsureSystemDriveFileResult> {
		const sourceFile = await this.findSourceFile(args);
		if (sourceFile != null && this.isReusableSystemFile(sourceFile)) {
			const reusable = await this.markReusableSystemFile(sourceFile);
			if (reusable != null) {
				return { file: reusable.file, created: false, reused: true, leaseToken: reusable.leaseToken };
			}
		}

		if (args.url != null) {
			const candidate = await this.findReusableSystemFileByUrl(args.url);
			if (candidate != null) {
				const reusable = await this.markReusableSystemFile(candidate);
				if (reusable != null) {
					return { file: reusable.file, created: false, reused: true, leaseToken: reusable.leaseToken };
				}
			}
		}

		const url = args.url ?? sourceFile?.url;
		if (url == null) {
			throw new Error('No source URL or file was specified for system drive file.');
		}

		const file = await this.copyFileWithRetry(sourceFile, url, args);
		return { file, created: true, reused: false };
	}

	private async releaseSystemFileReuse(fileId: MiDriveFile['id'], leaseToken?: string): Promise<void> {
		if (leaseToken == null) return;
		await this.redisForPub.hdel(this.reuseLeaseKey(fileId), leaseToken);
	}

	@bindThis
	public async commitSystemFileReference(result: EnsureSystemDriveFileResult): Promise<void> {
		if (!result.reused) return;
		try {
			await this.releaseSystemFileReuse(result.file.id, result.leaseToken);
		} catch (err) {
			this.logger.warn('Failed to release system drive file reuse lease', {
				error: err instanceof Error ? err.message : String(err),
				fileId: result.file.id,
			});
		}
	}

	/**
	 * ensureSystemFile で新規作成したファイルに紐付く DB 登録/更新が失敗したときの補償削除。
	 */
	@bindThis
	public async discardCreatedFile(result: EnsureSystemDriveFileResult): Promise<void> {
		if (result.reused) {
			await this.commitSystemFileReference(result);
		}
		if (!result.created) return;
		try {
			await this.deleteSystemFileIfUnreferenced(result.file);
		} catch (err) {
			this.logger.warn('Failed to discard unused system drive file', {
				error: err instanceof Error ? err.message : String(err),
				fileId: result.file.id,
			});
		}
	}

	private fileUrls(file: MiDriveFile): string[] {
		return [...new Set([file.url, file.webpublicUrl, file.thumbnailUrl].filter((url): url is string => typeof url === 'string' && url.length > 0))];
	}

	private metaReferencesUrl(meta: Record<string, any>, urls: Set<string>): boolean {
		for (const key of metaImageUrlKeys) {
			const value = meta[key];
			if (typeof value === 'string' && urls.has(value)) return true;
		}

		if (Array.isArray(meta.backgroundImageUrls)) {
			for (const item of meta.backgroundImageUrls) {
				if (typeof item?.url === 'string' && urls.has(item.url)) return true;
			}
		}

		return false;
	}

	private async hasDirectFileReference(file: MiDriveFile, manager: EntityManager): Promise<boolean> {
		const usersRepository = manager.getRepository(this.usersRepository.target);
		const pagesRepository = manager.getRepository(this.pagesRepository.target);
		const channelsRepository = manager.getRepository(this.channelsRepository.target);
		const chatMessagesRepository = manager.getRepository(this.chatMessagesRepository.target);
		const notesRepository = manager.getRepository(this.notesRepository.target);
		const noteDraftsRepository = manager.getRepository(this.noteDraftsRepository.target);
		const galleryPostsRepository = manager.getRepository(this.galleryPostsRepository.target);

		if (await usersRepository.exists({ where: [{ avatarId: file.id }, { bannerId: file.id }] })) return true;
		if (await pagesRepository.exists({ where: { eyeCatchingImageId: file.id } })) return true;
		if (await channelsRepository.exists({ where: { bannerId: file.id } })) return true;
		if (await chatMessagesRepository.exists({ where: { fileId: file.id } })) return true;
		if (await notesRepository.createQueryBuilder('note')
			.where(':fileId = ANY(note.fileIds)', { fileId: file.id })
			.getExists()) return true;
		if (await noteDraftsRepository.createQueryBuilder('draft')
			.where(':fileId = ANY(draft.fileIds)', { fileId: file.id })
			.getExists()) return true;
		return await galleryPostsRepository.createQueryBuilder('galleryPost')
			.where(':fileId = ANY(galleryPost.fileIds)', { fileId: file.id })
			.getExists();
	}

	/**
	 * URL/ID ベースの後方互換参照スキャン。案Cの参照テーブル化までは、
	 * ownerless file の削除可否をここで判定する。
	 */
	private async isSystemFileReferencedWithManager(file: MiDriveFile, manager: EntityManager): Promise<boolean> {
		const urls = this.fileUrls(file);
		if (urls.length === 0) return false;

		const emojisRepository = manager.getRepository(this.emojisRepository.target);
		const avatarDecorationsRepository = manager.getRepository(this.avatarDecorationsRepository.target);
		const rolesRepository = manager.getRepository(this.rolesRepository.target);
		const adsRepository = manager.getRepository(this.adsRepository.target);
		const announcementsRepository = manager.getRepository(this.announcementsRepository.target);
		const metasRepository = manager.getRepository(this.metasRepository.target);

		if (await emojisRepository.exists({ where: [{ originalUrl: In(urls) }, { publicUrl: In(urls) }] })) return true;
		if (await avatarDecorationsRepository.exists({ where: { url: In(urls) } })) return true;
		if (await rolesRepository.exists({ where: { iconUrl: In(urls) } })) return true;
		if (await adsRepository.exists({ where: { imageUrl: In(urls) } })) return true;
		if (await announcementsRepository.exists({ where: { imageUrl: In(urls) } })) return true;
		if (await this.hasDirectFileReference(file, manager)) return true;

		const urlSet = new Set(urls);
		const metas = await metasRepository.find();
		return metas.some(meta => this.metaReferencesUrl(meta, urlSet));
	}

	@bindThis
	public async isSystemFileReferenced(file: MiDriveFile): Promise<boolean> {
		return await this.withMasterManager(manager => this.isSystemFileReferencedWithManager(file, manager));
	}

	@bindThis
	public async deleteSystemFileIfUnreferenced(file: MiDriveFile): Promise<boolean> {
		if (file.userId != null) return false;

		const unlock = await this.acquireFileLock(file.id);
		if (unlock == null) return false;

		try {
			const current = await this.withMasterManager(async manager => {
				const currentFile = await manager.getRepository(MiDriveFile).findOneBy({ id: file.id });
				if (currentFile == null || currentFile.userId != null) return null;
				if (await this.redisForPub.exists(this.reuseLeaseKey(file.id))) return null;
				if (await this.isSystemFileReferencedWithManager(currentFile, manager)) return null;
				return currentFile;
			});
			if (current == null) return false;

			await this.driveService.deleteFileSync(current);
			return true;
		} finally {
			await unlock();
		}
	}

	@bindThis
	public async deleteUnreferencedSystemFilesByUrls(urls: (string | null | undefined)[]): Promise<void> {
		const targets = [...new Set(urls.filter((url): url is string => typeof url === 'string' && url.length > 0))];
		if (targets.length === 0) return;

		let files: MiDriveFile[];
		try {
			files = await this.driveFilesRepository.createQueryBuilder('file')
				.where('file.userId IS NULL')
				.andWhere(new Brackets(qb => {
					qb.where('file.url IN (:...urls)', { urls: targets })
						.orWhere('file.webpublicUrl IN (:...urls)', { urls: targets })
						.orWhere('file.thumbnailUrl IN (:...urls)', { urls: targets });
				}))
				.getMany();
		} catch (err) {
			this.logger.warn('Failed to find unreferenced system drive files', {
				error: err instanceof Error ? err.message : String(err),
				urls: targets,
			});
			return;
		}

		for (const file of files) {
			try {
				await this.deleteSystemFileIfUnreferenced(file);
			} catch (err) {
				this.logger.warn('Failed to delete unreferenced system drive file', {
					error: err instanceof Error ? err.message : String(err),
					fileId: file.id,
				});
			}
		}
	}

	@bindThis
	public async cleanupOrphanedSystemFiles(): Promise<{ scanned: number; deleted: number; referenced: number; failed: number }> {
		const result = { scanned: 0, deleted: 0, referenced: 0, failed: 0 };
		let cursor: MiDriveFile['id'] | null = null;

		while (true) {
			const files = await this.driveFilesRepository.find({
				where: {
					userId: IsNull(),
					...(cursor ? { id: MoreThan(cursor) } : {}),
				},
				take: 100,
				order: { id: 'ASC' },
			});

			if (files.length === 0) break;
			cursor = files.at(-1)!.id;

			for (const file of files) {
				result.scanned++;
				try {
					if (await this.deleteSystemFileIfUnreferenced(file)) {
						result.deleted++;
					} else {
						result.referenced++;
					}
				} catch (err) {
					result.failed++;
					this.logger.warn('Failed to clean orphaned system drive file', {
						error: err instanceof Error ? err.message : String(err),
						fileId: file.id,
					});
				}
			}

			if (files.length < 100) break;
		}

		return result;
	}
}
