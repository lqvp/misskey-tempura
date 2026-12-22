/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import JSON5 from 'json5';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { AnnualRecapImageService, compileAnnualRecapTheme } from '@/core/AnnualRecapImageService.js';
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
	driveFileId?: string | null,
) => Promise<string | null>;

type RenderImage = (input: unknown) => Promise<Buffer>;

function findRepositoryRoot(): string {
	let directory = process.cwd();
	while (true) {
		if (existsSync(resolve(directory, 'packages/frontend-shared/themes/night-pink.json5'))) return directory;
		const parent = dirname(directory);
		if (parent === directory) throw new Error('Repository root not found');
		directory = parent;
	}
}

function createService(input: {
	file: MiDriveFile;
	objectBody: Buffer;
	send: ReturnType<typeof vi.fn>;
	mediaProxy?: string;
	videoThumbnailGenerator?: string;
	rootDir?: string;
	objectStorageBaseUrl?: string;
}) {
	const config = {
		url: 'https://misskey.example',
		rootDir: input.rootDir ?? '/tmp',
		mediaProxy: input.mediaProxy ?? 'https://misskey.example/proxy',
		videoThumbnailGenerator: input.videoThumbnailGenerator ?? null,
	} as Config;
	const meta = {
		useObjectStorage: true,
		objectStorageBucket: 'bucket',
		objectStorageBaseUrl: input.objectStorageBaseUrl ?? 'http://minio:9000/bucket',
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
		const { service, findOne, s3GetObject } = createService({ file, objectBody: png, send });
		const fetchRasterImage = (service as unknown as { fetchRasterImage: FetchRasterImage }).fetchRasterImage.bind(service);
		const proxied = `https://misskey.example/proxy/avatar.webp?url=${encodeURIComponent(file.webpublicUrl!)}`;

		const rasterized = await fetchRasterImage(proxied, 32, 32, 'cover', new Map());

		expect(rasterized).toMatch(/^data:image\/png;base64,/);
		expect(s3GetObject).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			Bucket: 'bucket',
			Key: 'prefix/webpublic/object.webp',
		}));
		expect(findOne).toHaveBeenNthCalledWith(1, { where: { webpublicAccessKey: 'prefix/webpublic/object.webp' } });
		expect(send).not.toHaveBeenCalled();
	});

	it('uses Japanese labels for null language even when en-US has recap translations', async () => {
		const rootDir = mkdtempSync(resolve(tmpdir(), 'recap-locale-'));
		try {
			mkdirSync(resolve(rootDir, 'locales'));
			writeFileSync(resolve(rootDir, 'locales', 'ja-JP.yml'), '_annualRecap:\n  title: "日本語のタイトル"\n');
			writeFileSync(resolve(rootDir, 'locales', 'en-US.yml'), '_annualRecap:\n  title: "English title"\n');
			const file = {
				size: 1,
				accessKey: 'prefix/original/object.png',
				webpublicAccessKey: null,
				thumbnailAccessKey: null,
				url: 'http://minio:9000/bucket/prefix/original/object.png',
				webpublicUrl: null,
				thumbnailUrl: null,
				uri: null,
				storedInternal: false,
			} as MiDriveFile;
			const { service } = createService({ file, objectBody: Buffer.alloc(0), send: vi.fn(), rootDir });
			const loadRecapLocale = (service as unknown as { loadRecapLocale: (lang: string | null) => Promise<Record<string, string>> }).loadRecapLocale.bind(service);

			expect((await loadRecapLocale(null)).title).toBe('日本語のタイトル');
			expect((await loadRecapLocale('ja-JP')).title).toBe('日本語のタイトル');
			expect((await loadRecapLocale('en-US')).title).toBe('English title');
		} finally {
			rmSync(rootDir, { recursive: true, force: true });
		}
	});

	it('does not render sensitive cached drive files', async () => {
		const png = await sharp({
			create: { width: 2, height: 2, channels: 3, background: '#00ffff' },
		}).png().toBuffer();
		const file = {
			size: png.length,
			accessKey: 'prefix/original/sensitive.png',
			webpublicAccessKey: null,
			thumbnailAccessKey: null,
			url: 'http://minio:9000/bucket/prefix/original/sensitive.png',
			webpublicUrl: null,
			thumbnailUrl: null,
			uri: 'https://remote.example/media/sensitive.png',
			storedInternal: false,
			isSensitive: true,
			isLink: false,
		} as MiDriveFile;
		const send = vi.fn(async () => ({
			headers: new Headers({ 'content-type': 'image/png' }),
			arrayBuffer: async () => png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength),
		}));
		const { service, s3GetObject } = createService({ file, objectBody: png, send });
		const fetchRasterImage = (service as unknown as { fetchRasterImage: FetchRasterImage }).fetchRasterImage.bind(service);
		const proxied = `https://misskey.example/proxy/static.webp?url=${encodeURIComponent(file.uri!)}`;

		const rasterized = await fetchRasterImage(proxied, 116, 68, 'cover', new Map());

		expect(rasterized).toBeNull();
		expect(s3GetObject).not.toHaveBeenCalled();
		expect(send).not.toHaveBeenCalled();
	});

	it('reads a note attachment by drive file id after the object storage public URL changes', async () => {
		const png = await sharp({
			create: { width: 2, height: 2, channels: 3, background: '#ff00ff' },
		}).png().toBuffer();
		const file = {
			id: 'file-1',
			size: png.length,
			accessKey: 'prefix/original/object.png',
			webpublicAccessKey: null,
			thumbnailAccessKey: null,
			url: 'https://old-cdn.example/bucket/prefix/original/object.png',
			webpublicUrl: null,
			thumbnailUrl: null,
			uri: null,
			storedInternal: false,
			isSensitive: false,
			isLink: false,
		} as MiDriveFile;
		const send = vi.fn();
		const { service, s3GetObject } = createService({ file, objectBody: png, send });
		const fetchRasterImage = (service as unknown as { fetchRasterImage: FetchRasterImage }).fetchRasterImage.bind(service);

		const rasterized = await fetchRasterImage(file.url, 116, 68, 'cover', new Map(), file.id);

		expect(rasterized).toMatch(/^data:image\/png;base64,/);
		expect(s3GetObject).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			Key: file.accessKey,
		}));
		expect(send).not.toHaveBeenCalled();
	});

	it('prefers the exact object storage URL over a same-origin files path prefix', async () => {
		const png = await sharp({
			create: { width: 2, height: 2, channels: 3, background: '#336699' },
		}).png().toBuffer();
		const file = {
			id: 'file-same-origin-s3',
			size: png.length,
			accessKey: 'prefix/original/object.png',
			webpublicAccessKey: null,
			thumbnailAccessKey: null,
			url: 'https://misskey.example/files/media/prefix/original/object.png',
			webpublicUrl: null,
			thumbnailUrl: null,
			uri: null,
			storedInternal: false,
			isSensitive: false,
			isLink: false,
		} as MiDriveFile;
		const send = vi.fn();
		const { service, s3GetObject } = createService({
			file,
			objectBody: png,
			send,
			objectStorageBaseUrl: 'https://misskey.example/files/media',
		});
		const fetchRasterImage = (service as unknown as { fetchRasterImage: FetchRasterImage }).fetchRasterImage.bind(service);

		const rasterized = await fetchRasterImage(file.url, 116, 68, 'cover', new Map(), file.id);

		expect(rasterized).toMatch(/^data:image\/png;base64,/);
		expect(s3GetObject).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			Key: file.accessKey,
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
	it('discards non-image HTTP responses instead of leaving their body unread', async () => {
		const body = new PassThrough();
		const arrayBuffer = vi.fn(async () => Buffer.alloc(0));
		const send = vi.fn(async () => ({
			headers: new Headers({ 'content-type': 'text/html' }),
			body,
			arrayBuffer,
		}));
		const file = {
			size: 0,
			accessKey: 'prefix/original/object.png',
			webpublicAccessKey: null,
			thumbnailAccessKey: null,
			url: 'http://minio:9000/bucket/prefix/original/object.png',
			webpublicUrl: null,
			thumbnailUrl: null,
			uri: null,
			storedInternal: false,
		} as MiDriveFile;
		const { service } = createService({ file, objectBody: Buffer.alloc(0), send });
		const fetchRasterImage = (service as unknown as { fetchRasterImage: FetchRasterImage }).fetchRasterImage.bind(service);

		const rasterized = await fetchRasterImage('https://remote.example/page.html', 116, 68, 'cover', new Map());

		expect(rasterized).toBeNull();
		expect(send).toHaveBeenCalledTimes(1);
		expect(arrayBuffer).not.toHaveBeenCalled();
		expect(body.destroyed).toBe(true);
	});
	it('compiles Night Pink through the same base dark theme pipeline as the frontend', () => {
		const rootDir = findRepositoryRoot();
		const themeDir = resolve(rootDir, 'packages/frontend-shared/themes');
		const baseTheme = JSON5.parse(readFileSync(resolve(themeDir, '_dark.json5'), 'utf8'));
		const nightPink = JSON5.parse(readFileSync(resolve(themeDir, 'night-pink.json5'), 'utf8'));

		const compiled = compileAnnualRecapTheme(baseTheme, nightPink);

		expect(compiled).toMatchObject({
			bg: 'rgb(22, 23, 25)',
			panel: 'rgb(32, 33, 36)',
			panelHighlight: 'rgb(39, 40, 44)',
			fg: 'rgb(216, 188, 191)',
			fgHighlighted: 'rgb(222, 198, 200)',
			fgTransparentWeak: 'rgba(216, 188, 191, 0.75)',
			accent: 'rgb(229, 149, 154)',
			accentLighten: 'rgb(239, 190, 193)',
			accentDarken: 'rgb(214, 88, 95)',
			buttonGradateB: 'rgb(173, 165, 229)',
		});
	});

	it('resolves theme constants like the frontend compiler', () => {
		const compiled = compileAnnualRecapTheme(
			{ props: { bg: '#000000', $accent: '#ff0000' } },
			{ props: { accent: '$accent', panel: ':lighten<10<@bg' } },
		);

		expect(compiled.accent).toBe('rgb(255, 0, 0)');
		expect(compiled.panel).toMatch(/^rgb\(/);
		expect(compiled).not.toHaveProperty('$accent');
	});

	it('renders recap panels with the compiled Night Pink panel color', async () => {
		const png = await sharp({
			create: { width: 2, height: 2, channels: 3, background: '#000000' },
		}).png().toBuffer();
		const file = {
			size: png.length,
			accessKey: 'prefix/original/object.png',
			webpublicAccessKey: null,
			thumbnailAccessKey: null,
			url: 'http://minio:9000/bucket/prefix/original/object.png',
			webpublicUrl: null,
			thumbnailUrl: null,
			uri: null,
			storedInternal: false,
		} as MiDriveFile;
		const { service } = createService({
			file,
			objectBody: png,
			send: vi.fn(),
			rootDir: findRepositoryRoot(),
		});
		const render = (service as unknown as { render: RenderImage }).render.bind(service);

		const rendered = await render({
			user: { id: 'user-1', username: 'alice', name: null, avatarUrl: null },
			year: 2024,
			includeFollowers: false,
			lang: 'ja-JP',
			stats: {
				notesCount: 1,
				activeDays: 1,
				longestStreak: 1,
				months: Array(12).fill(1),
				hourlyPosts: Array(24).fill(1),
				tag: null,
				reactions: [],
				receivedReactions: [],
				totalReceivedReactions: 0,
				busiestDay: null,
				mostRenoted: null,
				mostReacted: null,
				mostReplied: null,
			},
		});
		const pixel = await sharp(rendered)
			.extract({ left: 1240, top: 420, width: 1, height: 1 })
			.raw()
			.toBuffer();

		expect([pixel[0], pixel[1], pixel[2]]).toEqual([32, 33, 36]);
	});
});
