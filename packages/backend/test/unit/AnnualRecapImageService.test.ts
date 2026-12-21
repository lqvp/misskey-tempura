/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Readable } from 'node:stream';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { AnnualRecapImageService } from '@/core/AnnualRecapImageService.js';
import type { CustomEmojiService } from '@/core/CustomEmojiService.js';
import type { DriveService } from '@/core/DriveService.js';
import type { HttpRequestService } from '@/core/HttpRequestService.js';
import type { InternalStorageService } from '@/core/InternalStorageService.js';
import type { S3Service } from '@/core/S3Service.js';
import type { Config } from '@/config.js';
import type { DriveFilesRepository, MiDriveFile } from '@/models/_.js';
import type { MiMeta } from '@/models/Meta.js';

type FetchRasterImage = (
	imageUrl: string | null | undefined,
	width: number,
	height: number,
	fit: 'cover' | 'contain',
	cache: Map<string, Promise<string | null>>,
) => Promise<string | null>;

function createService(input: {
	file: MiDriveFile;
	objectBody: Buffer;
	send: ReturnType<typeof vi.fn>;
	mediaProxy?: string;
	videoThumbnailGenerator?: string;
}) {
	const config = {
		url: 'https://misskey.example',
		rootDir: '/tmp',
		mediaProxy: input.mediaProxy ?? 'https://misskey.example/proxy',
		videoThumbnailGenerator: input.videoThumbnailGenerator ?? null,
	} as Config;
	const meta = {
		useObjectStorage: true,
		objectStorageBucket: 'bucket',
	} as MiMeta;
	const driveFilesRepository = {
		findOne: vi.fn(async ({ where }: { where: Record<string, string> }) => {
			const [column, value] = Object.entries(where)[0];
			return input.file[column as keyof MiDriveFile] === value ? input.file : null;
		}),
	} as unknown as DriveFilesRepository;
	const s3Service = {
		getObject: vi.fn(async () => ({ Body: Readable.from([input.objectBody]) })),
	} as unknown as S3Service;
	const httpRequestService = {
		send: input.send,
	} as unknown as HttpRequestService;

	const service = new AnnualRecapImageService(
		config,
		meta,
		driveFilesRepository,
		{} as unknown as CustomEmojiService,
		{} as unknown as DriveService,
		httpRequestService,
		{} as unknown as InternalStorageService,
		s3Service,
	);
	return {
		service,
		findOne: driveFilesRepository.findOne as unknown as ReturnType<typeof vi.fn>,
		s3GetObject: s3Service.getObject as ReturnType<typeof vi.fn>,
	};
}

describe('AnnualRecapImageService', () => {
	it('unwraps media proxy URLs and reads matching object storage files without HTTP fallback', async () => {
		const png = await sharp({
			create: { width: 2, height: 2, channels: 3, background: '#ff0000' },
		}).png().toBuffer();
		const file = {
			size: png.length,
			accessKey: 'prefix/original/object.png',
			webpublicAccessKey: 'prefix/webpublic/object.webp',
			thumbnailAccessKey: 'prefix/thumbnail/object.webp',
			url: 'http://minio:9000/bucket/prefix/original/object.png',
			webpublicUrl: 'http://minio:9000/bucket/prefix/webpublic/object.webp',
			thumbnailUrl: 'http://minio:9000/bucket/prefix/thumbnail/object.webp',
			uri: null,
			storedInternal: false,
		} as MiDriveFile;
		const send = vi.fn();
		const { service, s3GetObject } = createService({ file, objectBody: png, send });
		const fetchRasterImage = (service as unknown as { fetchRasterImage: FetchRasterImage }).fetchRasterImage.bind(service);
		const proxied = `https://misskey.example/proxy/avatar.webp?url=${encodeURIComponent(file.webpublicUrl!)}`;

		const rasterized = await fetchRasterImage(proxied, 32, 32, 'cover', new Map());

		expect(rasterized).toMatch(/^data:image\/png;base64,/);
		expect(s3GetObject).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			Bucket: 'bucket',
			Key: 'prefix/webpublic/object.webp',
		}));
		expect(send).not.toHaveBeenCalled();
	});

	it('resolves proxied remote media through the cached object storage object', async () => {
		const png = await sharp({
			create: { width: 2, height: 2, channels: 3, background: '#00ff00' },
		}).png().toBuffer();
		const file = {
			size: png.length,
			accessKey: 'prefix/original/remote-cache.png',
			webpublicAccessKey: null,
			thumbnailAccessKey: null,
			url: 'http://minio:9000/bucket/prefix/original/remote-cache.png',
			webpublicUrl: null,
			thumbnailUrl: null,
			uri: 'https://remote.example/media/image.png',
			storedInternal: false,
		} as MiDriveFile;
		const send = vi.fn();
		const { service, s3GetObject } = createService({ file, objectBody: png, send });
		const fetchRasterImage = (service as unknown as { fetchRasterImage: FetchRasterImage }).fetchRasterImage.bind(service);
		const proxied = `https://misskey.example/proxy/static.webp?url=${encodeURIComponent(file.uri!)}`;

		const rasterized = await fetchRasterImage(proxied, 116, 68, 'cover', new Map());

		expect(rasterized).toMatch(/^data:image\/png;base64,/);
		expect(s3GetObject).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			Bucket: 'bucket',
			Key: 'prefix/original/remote-cache.png',
		}));
		expect(send).not.toHaveBeenCalled();
	});
	it('does not unwrap external video thumbnail generator URLs on the media proxy origin', async () => {
		const png = await sharp({
			create: { width: 2, height: 2, channels: 3, background: '#0000ff' },
		}).png().toBuffer();
		const file = {
			size: png.length,
			accessKey: 'prefix/original/video.mp4',
			webpublicAccessKey: null,
			thumbnailAccessKey: null,
			url: 'http://minio:9000/bucket/prefix/original/video.mp4',
			webpublicUrl: null,
			thumbnailUrl: null,
			uri: null,
			storedInternal: false,
		} as MiDriveFile;
		const send = vi.fn(async () => ({
			headers: new Headers({ 'content-type': 'image/png' }),
			arrayBuffer: async () => png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength),
		}));
		const { service } = createService({
			file,
			objectBody: png,
			send,
			mediaProxy: 'https://media.example',
			videoThumbnailGenerator: 'https://media.example',
		});
		const fetchRasterImage = (service as unknown as { fetchRasterImage: FetchRasterImage }).fetchRasterImage.bind(service);
		const videoUrl = 'http://minio:9000/bucket/prefix/original/video.mp4';
		const thumbnailUrl = `https://media.example/thumbnail.webp?thumbnail=1&url=${encodeURIComponent(videoUrl)}`;

		const rasterized = await fetchRasterImage(thumbnailUrl, 116, 68, 'cover', new Map());

		expect(rasterized).toMatch(/^data:image\/png;base64,/);
		expect(send).toHaveBeenCalledWith(thumbnailUrl, expect.anything(), expect.anything());
	});

	it('fetches uncached external media through the configured external media proxy', async () => {
		const png = await sharp({
			create: { width: 2, height: 2, channels: 3, background: '#ffff00' },
		}).png().toBuffer();
		const file = {
			size: png.length,
			accessKey: 'prefix/original/other.png',
			webpublicAccessKey: null,
			thumbnailAccessKey: null,
			url: 'http://minio:9000/bucket/prefix/original/other.png',
			webpublicUrl: null,
			thumbnailUrl: null,
			uri: null,
			storedInternal: false,
		} as MiDriveFile;
		const send = vi.fn(async () => ({
			headers: new Headers({ 'content-type': 'image/png' }),
			arrayBuffer: async () => png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength),
		}));
		const { service, s3GetObject } = createService({
			file,
			objectBody: png,
			send,
			mediaProxy: 'https://media.example',
		});
		const fetchRasterImage = (service as unknown as { fetchRasterImage: FetchRasterImage }).fetchRasterImage.bind(service);
		const originUrl = 'https://remote.example/media/uncached.png';
		const proxied = `https://media.example/image.webp?url=${encodeURIComponent(originUrl)}`;

		const rasterized = await fetchRasterImage(proxied, 116, 68, 'cover', new Map());

		expect(rasterized).toMatch(/^data:image\/png;base64,/);
		expect(s3GetObject).not.toHaveBeenCalled();
		expect(send).toHaveBeenCalledWith(proxied, expect.objectContaining({
			isLocalAddressAllowed: false,
		}), expect.anything());
	});
	it('resolves same-origin file URLs through indexed access keys before direct URL columns', async () => {
		const png = await sharp({
			create: { width: 2, height: 2, channels: 3, background: '#ff00ff' },
		}).png().toBuffer();
		const file = {
			size: png.length,
			accessKey: 'prefix/original/object.png',
			webpublicAccessKey: null,
			thumbnailAccessKey: null,
			url: 'https://misskey.example/files/prefix/original/object.png',
			webpublicUrl: null,
			thumbnailUrl: null,
			uri: null,
			storedInternal: false,
		} as MiDriveFile;
		const send = vi.fn();
		const { service, findOne, s3GetObject } = createService({ file, objectBody: png, send });
		const fetchRasterImage = (service as unknown as { fetchRasterImage: FetchRasterImage }).fetchRasterImage.bind(service);

		const rasterized = await fetchRasterImage(file.url, 116, 68, 'cover', new Map());

		expect(rasterized).toMatch(/^data:image\/png;base64,/);
		expect(findOne).toHaveBeenNthCalledWith(1, { where: { webpublicAccessKey: file.accessKey } });
		expect(s3GetObject).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			Key: file.accessKey,
		}));
	});
});
