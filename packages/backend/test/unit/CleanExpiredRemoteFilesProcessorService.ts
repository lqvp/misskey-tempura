/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { Test, type TestingModule } from '@nestjs/testing';
import type { DataSource } from 'typeorm';
import { GlobalModule } from '@/GlobalModule.js';
import { CleanExpiredRemoteFilesProcessorService } from '@/queue/processors/CleanExpiredRemoteFilesProcessorService.js';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import type { DriveFilesRepository, UsersRepository, MiDriveFile } from '@/models/_.js';

describe('CleanExpiredRemoteFilesProcessorService', () => {
	let app: TestingModule;
	let db: DataSource;
	let config: Config;
	let driveFilesRepository: DriveFilesRepository;
	let usersRepository: UsersRepository;

	function createService(objectStorageCacheDays: number | null, deleteFileSync?: (file: MiDriveFile) => Promise<void>) {
		const logger = {
			debug: vi.fn(),
			info: vi.fn(),
			succ: vi.fn(),
			warn: vi.fn(),
		};
		const driveService = {
			deleteFileSync: vi.fn(deleteFileSync ?? (async () => {})),
		};
		const queueLoggerService = {
			logger: {
				createSubLogger: vi.fn(() => logger),
			},
		};
		const metaService = {
			fetch: vi.fn(async () => ({ objectStorageCacheDays })),
		};

		const service = new CleanExpiredRemoteFilesProcessorService(
			driveFilesRepository,
			usersRepository,
			config,
			db,
			driveService as any,
			queueLoggerService as any,
			metaService as any,
		);

		return { service, driveService };
	}

	function driveFile(id: string, cachedAt: Date, data: Partial<MiDriveFile> = {}): Partial<MiDriveFile> {
		return {
			id,
			userHost: 'remote.example',
			md5: id.padEnd(32, '0').slice(0, 32),
			name: `${id}.png`,
			type: 'image/png',
			size: 1,
			storedInternal: false,
			url: `https://cache.example/${id}`,
			uri: `https://remote.example/${id}`,
			isLink: false,
			cachedAt,
			...data,
		};
	}

	beforeAll(async () => {
		app = await Test.createTestingModule({
			imports: [GlobalModule],
		}).compile();
		app.enableShutdownHooks();

		db = app.get(DI.db);
		config = app.get(DI.config);
		driveFilesRepository = app.get(DI.driveFilesRepository);
		usersRepository = app.get(DI.usersRepository);
	});

	afterAll(async () => {
		await app.close();
	});

	afterEach(async () => {
		await driveFilesRepository.createQueryBuilder().delete().execute();
	});

	test('deletes expired remote cache files in cachedAt/id order and ignores non-target rows', async () => {
		const now = Date.now();
		const old = new Date(now - (10 * 24 * 60 * 60 * 1000));
		const older = new Date(now - (11 * 24 * 60 * 60 * 1000));
		const fresh = new Date(now);

		await driveFilesRepository.insert([
			driveFile('df-tie-b', old),
			driveFile('df-oldest', older),
			driveFile('df-tie-a', old),
			driveFile('df-fresh', fresh),
			driveFile('df-local', older, { userHost: null }),
			driveFile('df-link', older, { isLink: true }),
		]);

		const { service, driveService } = createService(7, async file => {
			await driveFilesRepository.update(file.id, { isLink: true });
		});

		await service.process();

		expect(driveService.deleteFileSync.mock.calls.map(([file]) => file.id)).toEqual([
			'df-oldest',
			'df-tie-a',
			'df-tie-b',
		]);

		const rows = await driveFilesRepository.find();
		const byId = new Map(rows.map(row => [row.id, row]));
		expect(byId.get('df-oldest')?.isLink).toBe(true);
		expect(byId.get('df-tie-a')?.isLink).toBe(true);
		expect(byId.get('df-tie-b')?.isLink).toBe(true);
		expect(byId.get('df-fresh')?.isLink).toBe(false);
		expect(byId.get('df-local')?.isLink).toBe(false);
		expect(byId.get('df-link')?.isLink).toBe(true);
	});

	test('makes progress with the keyset cursor even when replica lag leaves deleted rows selectable', async () => {
		const old = new Date(Date.now() - (10 * 24 * 60 * 60 * 1000));
		await driveFilesRepository.insert(Array.from({ length: 10 }, (_, index) =>
			driveFile(`df-lag-${index.toString().padStart(2, '0')}`, old),
		));

		const { service, driveService } = createService(7);

		await service.process();

		const ids = driveService.deleteFileSync.mock.calls.map(([file]) => file.id);
		expect(ids).toHaveLength(10);
		expect(new Set(ids).size).toBe(10);
		expect(ids).toEqual([...ids].sort());
	});

	test('does nothing when remote file cache expiry is disabled', async () => {
		const { service, driveService } = createService(null);

		await service.process();

		expect(driveService.deleteFileSync).not.toHaveBeenCalled();
	});
});
