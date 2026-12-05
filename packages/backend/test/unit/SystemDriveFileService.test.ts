/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Test, TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { CoreModule } from '@/core/CoreModule.js';
import { CustomEmojiService } from '@/core/CustomEmojiService.js';
import { DriveService } from '@/core/DriveService.js';
import { IdService } from '@/core/IdService.js';
import { InternalStorageService } from '@/core/InternalStorageService.js';
import { SystemDriveFileService } from '@tempura/backend/core/SystemDriveFileService.js';
import { DI } from '@/di-symbols.js';
import { GlobalModule } from '@/GlobalModule.js';
import type { DriveFilesRepository, EmojisRepository, UserProfilesRepository, UsersRepository } from '@/models/_.js';
import type { MiDriveFile } from '@/models/DriveFile.js';
import type { MiUser } from '@/models/User.js';

const resourcePath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../resources/192.png');

describe('SystemDriveFileService', () => {
	let app: TestingModule;
	let service: SystemDriveFileService;
	let customEmojiService: CustomEmojiService;
	let driveService: DriveService;
	let internalStorageService: InternalStorageService;
	let idService: IdService;
	let driveFilesRepository: DriveFilesRepository;
	let emojisRepository: EmojisRepository;
	let usersRepository: UsersRepository;
	let userProfilesRepository: UserProfilesRepository;

	async function createUser(): Promise<MiUser> {
		const user = await usersRepository.insert({
			id: idService.gen(),
			username: `system-file-test-${idService.gen().toLowerCase()}`,
			usernameLower: `system-file-test-${idService.gen().toLowerCase()}`,
		}).then(x => usersRepository.findOneByOrFail(x.identifiers[0]));
		await userProfilesRepository.insert({ userId: user.id });
		return user;
	}

	async function addFile(user: MiUser | null): Promise<MiDriveFile> {
		return await driveService.addFile({
			user: user == null ? null : { id: user.id, host: null },
			path: resourcePath,
			name: '192.png',
			force: true,
		});
	}

	async function deleteUser(user: MiUser) {
		await userProfilesRepository.delete({ userId: user.id });
		await usersRepository.delete({ id: user.id });
	}

	beforeAll(async () => {
		app = await Test.createTestingModule({
			imports: [GlobalModule, CoreModule],
		}).compile();
		app.enableShutdownHooks();

		service = app.get(SystemDriveFileService);
		customEmojiService = app.get(CustomEmojiService);
		driveService = app.get(DriveService);
		internalStorageService = app.get(InternalStorageService);
		idService = app.get(IdService);
		driveFilesRepository = app.get(DI.driveFilesRepository);
		emojisRepository = app.get(DI.emojisRepository);
		usersRepository = app.get(DI.usersRepository);
		userProfilesRepository = app.get(DI.userProfilesRepository);
	});

	afterAll(async () => {
		await app.close();
	});

	test('already ownerless files are reused instead of copied', async () => {
		const original = await addFile(null);
		const beforeCount = await driveFilesRepository.count();

		const result = await service.ensureSystemFile({ fileId: original.id, url: original.url });

		expect(result.reused).toBe(true);
		expect(result.created).toBe(false);
		expect(result.file.id).toBe(original.id);
		expect(await driveFilesRepository.count()).toBe(beforeCount);

		await driveService.deleteFileSync(original);
	});

	test('user-owned source files are copied and left in place', async () => {
		const user = await createUser();
		const original = await addFile(user);

		const result = await service.ensureSystemFile({ fileId: original.id, url: original.url });

		expect(result.created).toBe(true);
		expect(result.file.id).not.toBe(original.id);
		expect(result.file.userId).toBeNull();
		expect(await driveFilesRepository.findOneBy({ id: original.id })).not.toBeNull();
		expect(fs.existsSync(internalStorageService.resolvePath(original.accessKey!))).toBe(true);

		await driveService.deleteFileSync(result.file);
		await driveService.deleteFileSync(original);
		await deleteUser(user);
	});

	test('custom emoji registration copies the source and deletion removes only the system copy', async () => {
		const user = await createUser();
		const source = await addFile(user);
		const name = `system_file_emoji_${idService.gen().toLowerCase()}`;

		const emoji = await customEmojiService.add({
			originalUrl: source.url,
			fileId: source.id,
			publicUrl: source.webpublicUrl ?? source.url,
			fileType: source.webpublicType ?? source.type,
			name,
			category: null,
			aliases: [],
			host: null,
			license: null,
			isSensitive: false,
			localOnly: false,
			roleIdsThatCanBeUsedThisEmojiAsReaction: [],
		});

		expect(await driveFilesRepository.findOneBy({ id: source.id })).not.toBeNull();
		const systemFile = await driveFilesRepository.findOneByOrFail({ url: emoji.originalUrl });
		expect(systemFile.id).not.toBe(source.id);
		expect(systemFile.userId).toBeNull();

		await customEmojiService.delete(emoji.id);
		expect(await driveFilesRepository.findOneBy({ id: systemFile.id })).toBeNull();
		expect(await driveFilesRepository.findOneBy({ id: source.id })).not.toBeNull();

		await driveService.deleteFileSync(source);
		await deleteUser(user);
	});

	test('referenced emoji files are protected and become removable after deletion', async () => {
		const file = await addFile(null);
		const emojiId = idService.gen();
		await emojisRepository.insert({
			id: emojiId,
			updatedAt: new Date(),
			name: `system_file_test_${emojiId.toLowerCase()}`,
			host: null,
			originalUrl: file.url,
			publicUrl: file.url,
			type: file.type,
			aliases: [],
			isSensitive: false,
			localOnly: false,
			roleIdsThatCanBeUsedThisEmojiAsReaction: [],
		});

		expect(await service.isSystemFileReferenced(file)).toBe(true);
		expect(await service.deleteSystemFileIfUnreferenced(file)).toBe(false);

		await emojisRepository.delete({ id: emojiId });
		expect(await service.deleteSystemFileIfUnreferenced(file)).toBe(true);
		expect(await driveFilesRepository.findOneBy({ id: file.id })).toBeNull();
	});

	test('deleting an emoji that reused a system file removes the file after commit', async () => {
		const source = await addFile(null);
		const name = `system_file_reused_emoji_${idService.gen().toLowerCase()}`;

		const emoji = await customEmojiService.add({
			originalUrl: source.url,
			fileId: source.id,
			publicUrl: source.webpublicUrl ?? source.url,
			fileType: source.webpublicType ?? source.type,
			name,
			category: null,
			aliases: [],
			host: null,
			license: null,
			isSensitive: false,
			localOnly: false,
			roleIdsThatCanBeUsedThisEmojiAsReaction: [],
		});
		expect(emoji.originalUrl).toBe(source.url);

		await customEmojiService.delete(emoji.id);
		expect(await driveFilesRepository.findOneBy({ id: source.id })).toBeNull();
	});

	test('overlapping reuse leases are released independently', async () => {
		const file = await addFile(null);

		const first = await service.ensureSystemFile({ fileId: file.id, url: file.url });
		const second = await service.ensureSystemFile({ fileId: file.id, url: file.url });
		expect(first.file.id).toBe(file.id);
		expect(second.file.id).toBe(file.id);

		await service.commitSystemFileReference(first);
		expect(await service.deleteSystemFileIfUnreferenced(file)).toBe(false);

		await service.commitSystemFileReference(second);
		expect(await service.deleteSystemFileIfUnreferenced(file)).toBe(true);
		expect(await driveFilesRepository.findOneBy({ id: file.id })).toBeNull();
	});

	test('compensation deletion keeps files that gained another reference', async () => {
		const file = await addFile(null);
		const emojiId = idService.gen();
		await emojisRepository.insert({
			id: emojiId,
			updatedAt: new Date(),
			name: `system_file_compensation_${emojiId.toLowerCase()}`,
			host: null,
			originalUrl: file.url,
			publicUrl: file.url,
			type: file.type,
			aliases: [],
			isSensitive: false,
			localOnly: false,
			roleIdsThatCanBeUsedThisEmojiAsReaction: [],
		});

		await service.discardCreatedFile({ file, created: true, reused: false });
		expect(await driveFilesRepository.findOneBy({ id: file.id })).not.toBeNull();

		await emojisRepository.delete({ id: emojiId });
		expect(await service.deleteSystemFileIfUnreferenced(file)).toBe(true);
	});
});
