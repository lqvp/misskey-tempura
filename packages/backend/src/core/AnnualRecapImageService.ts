/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs/promises';
import { pipeline, Readable, Writable } from 'node:stream';
import { resolve } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import sharp from 'sharp';
import * as mfm from 'mfm-js';
import { load as loadYaml } from 'js-yaml';
import JSON5 from 'json5';
import tinycolor from 'tinycolor2';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import type { MiUser } from '@/models/User.js';
import type { MiDriveFile } from '@/models/DriveFile.js';
import type { MiMeta } from '@/models/Meta.js';
import type { DriveFilesRepository } from '@/models/_.js';
import type { Packed } from '@/misc/json-schema.js';
import { CustomEmojiService } from '@/core/CustomEmojiService.js';
import { DriveService } from '@/core/DriveService.js';
import { HttpRequestService, discardResponseBody } from '@/core/HttpRequestService.js';
import { InternalStorageService } from '@/core/InternalStorageService.js';
import { S3Service } from '@/core/S3Service.js';
import { createTemp } from '@/misc/create-temp.js';
import { bindThis } from '@/decorators.js';

type Ranking = {
	name: string;
	count: number;
};

export type AnnualRecapImageStats = {
	notesCount: number;
	activeDays: number;
	longestStreak: number;
	months: number[];
	hourlyPosts: number[];
	tag: Ranking | null;
	reactions: Ranking[];
	receivedReactions: Ranking[];
	totalReceivedReactions: number;
	busiestDay: {
		month: number;
		day: number;
		count: number;
	} | null;
	mostRenoted: Packed<'Note'> | null;
	mostReacted: Packed<'Note'> | null;
	mostReplied: Packed<'Note'> | null;
};

export type RenderImageInput = {
	user: MiUser;
	stats: AnnualRecapImageStats;
	year: number;
	includeFollowers: boolean;
	lang: string | null;
	avatarFileUrl?: string | null;
	avatarFileId?: string | null;
};

type SimpleMfmNode = {
	type: string;
	props?: Record<string, unknown>;
	children?: SimpleMfmNode[];
};

const WIDTH = 1280;
const HEIGHT = 720;
const FONT_FAMILY = 'Noto Sans CJK JP, Noto Sans, Noto Color Emoji, DejaVu Sans, sans-serif';
const SOURCE_IMAGE_SIZE_LIMIT = 3 * 1024 * 1024;
const MAX_THEME_REFERENCE_DEPTH = 8;

type ThemeDefinition = {
	base?: 'dark' | 'light';
	props: Record<string, string>;
};

type RecapColors = {
	background: string;
	backgroundEnd: string;
	panel: string;
	panelHighlight: string;
	inset: string;
	text: string;
	textStrong: string;
	textMuted: string;
	accent: string;
	accentLighten: string;
	accentDarken: string;
	accentSoft: string;
	secondaryAccent: string;
};

const FALLBACK_RECAP_THEME: Record<string, string> = {
	bg: '#161719',
	panel: '#202124',
	panelHighlight: '#27282c',
	folderHeaderBg: 'rgba(229, 149, 154, 0.08)',
	fg: '#d8bcbf',
	fgHighlighted: '#dec6c8',
	fgTransparentWeak: 'rgba(216, 188, 191, 0.75)',
	accent: '#e5959a',
	accentLighten: '#efbec1',
	accentDarken: '#d6585f',
	accentedBg: 'rgba(229, 149, 154, 0.15)',
	buttonGradateB: '#ada5e5',
};

function themeReferenceColor(props: Record<string, string>, key: string, stack: string[], depth: number): tinycolor.Instance {
	if (depth >= MAX_THEME_REFERENCE_DEPTH) throw new Error('Theme reference limit exceeded');
	if (stack.includes(key)) throw new Error('Theme contains circular references');
	const nextValue = props[key];
	if (typeof nextValue !== 'string') throw new Error(`Theme references missing property: ${key}`);
	return themeColor(props, nextValue, [...stack, key], depth + 1);
}

function themeColor(props: Record<string, string>, value: string, stack: string[] = [], depth = 0): tinycolor.Instance {
	if (value.startsWith('@')) return themeReferenceColor(props, value.substring(1), stack, depth);
	if (value.startsWith('$')) return themeReferenceColor(props, value, stack, depth);
	if (!value.startsWith(':')) return tinycolor(value);
	if (depth >= MAX_THEME_REFERENCE_DEPTH) throw new Error('Theme reference limit exceeded');

	const parts = value.split('<');
	const func = parts.shift()?.substring(1);
	const arg = Number.parseFloat(parts.shift() ?? '');
	if (func == null || !Number.isFinite(arg)) return tinycolor(value);
	const color = themeColor(props, parts.join('<'), stack, depth + 1);
	switch (func) {
		case 'darken': return color.darken(arg);
		case 'lighten': return color.lighten(arg);
		case 'alpha': return color.setAlpha(arg);
		case 'hue': return color.spin(arg);
		case 'saturate': return color.saturate(arg);
		default: return color;
	}
}

export function compileAnnualRecapTheme(baseTheme: ThemeDefinition, theme: ThemeDefinition): Record<string, string> {
	const props = { ...baseTheme.props, ...theme.props };
	return Object.fromEntries(Object.entries(props).filter(([key]) => !key.startsWith('$')).map(([key, value]) => {
		if (value.startsWith('"')) return [key, value.replace(/^"\s*/, '')];
		return [key, themeColor(props, value).toRgbString()];
	}));
}

function createRecapColors(theme: Record<string, string>): RecapColors {
	const color = (key: string) => theme[key] ?? FALLBACK_RECAP_THEME[key];
	const background = color('bg');
	return {
		background,
		backgroundEnd: tinycolor(background).darken(3).toRgbString(),
		panel: color('panel'),
		panelHighlight: color('panelHighlight'),
		inset: color('folderHeaderBg'),
		text: color('fg'),
		textStrong: color('fgHighlighted'),
		textMuted: color('fgTransparentWeak'),
		accent: color('accent'),
		accentLighten: color('accentLighten'),
		accentDarken: color('accentDarken'),
		accentSoft: color('accentedBg'),
		secondaryAccent: color('buttonGradateB'),
	};
}

function readLimitedStream(stream: Readable, maxBytes: number): Promise<Buffer | null> {
	return new Promise(resolve => {
		const chunks: Buffer[] = [];
		let bytes = 0;
		const sink = new Writable({
			write(chunk: Buffer, _encoding, callback) {
				bytes += chunk.length;
				if (bytes > maxBytes) {
					callback(new Error('Image exceeds source size limit'));
					return;
				}
				chunks.push(chunk);
				callback();
			},
		});
		pipeline(stream, sink, err => {
			if (err != null || bytes > maxBytes) {
				resolve(null);
				return;
			}
			resolve(Buffer.concat(chunks, bytes));
		});
	});
}

function escapeXml(value: string): string {
	return value
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&apos;');
}

function charUnits(char: string): number {
	if (/\s/.test(char)) return 0.35;
	if (/[\x00-\xff]/.test(char)) return 0.56;
	return 1;
}

function truncateUnits(value: string, maxUnits: number): string {
	let units = 0;
	let result = '';
	for (const char of value) {
		const width = charUnits(char);
		if (units + width > maxUnits) return `${result}…`;
		units += width;
		result += char;
	}
	return result;
}

function wrapUnits(value: string, maxUnits: number, maxLines: number): string[] {
	const normalized = value.replace(/\s+/g, ' ').trim();
	if (normalized === '') return [];
	const lines: string[] = [];
	let line = '';
	let units = 0;
	let truncated = false;

	for (const char of normalized) {
		const width = charUnits(char);
		if (units + width > maxUnits) {
			lines.push(line);
			if (lines.length === maxLines) {
				truncated = true;
				break;
			}
			line = '';
			units = 0;
		}
		line += char;
		units += width;
	}

	if (!truncated && line !== '' && lines.length < maxLines) {
		lines.push(line);
	} else if (lines.length === maxLines) {
		truncated = truncated || normalized.length > lines.join('').length;
	}

	if (truncated && lines.length > 0) {
		const last = lines[lines.length - 1];
		lines[lines.length - 1] = truncateUnits(last, Math.max(1, maxUnits - 1));
	}
	return lines;
}

function sanitizeXmlText(value: string): string {
	return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
}

function textElement(x: number, y: number, value: string, size: number, fill: string, weight = 400, anchor = 'start'): string {
	return `<text x="${x}" y="${y}" font-family="${FONT_FAMILY}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${escapeXml(sanitizeXmlText(value))}</text>`;
}

function roundedRect(x: number, y: number, width: number, height: number, radius: number, fill: string, opacity = 1): string {
	return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="${fill}" fill-opacity="${opacity}"/>`;
}

function plainMfmText(source: string): string {
	const walk = (nodes: SimpleMfmNode[]): string => nodes.map(node => {
		switch (node.type) {
			case 'text': return typeof node.props?.text === 'string' ? node.props.text : '';
			case 'unicodeEmoji': return typeof node.props?.emoji === 'string' ? node.props.emoji : '';
			case 'emojiCode': return typeof node.props?.name === 'string' ? `:${node.props.name}:` : '';
			case 'hashtag': return typeof node.props?.hashtag === 'string' ? `#${node.props.hashtag}` : '';
			case 'mention': return typeof node.props?.acct === 'string' ? node.props.acct : '';
			case 'url': return typeof node.props?.url === 'string' ? node.props.url : '';
			case 'link': return node.children != null ? walk(node.children) : (typeof node.props?.url === 'string' ? node.props.url : '');
			case 'inlineCode': return typeof node.props?.code === 'string' ? node.props.code : '';
			case 'blockCode': return typeof node.props?.code === 'string' ? `${node.props.code}\n` : '';
			case 'mathInline': return typeof node.props?.formula === 'string' ? node.props.formula : '';
			case 'mathBlock': return typeof node.props?.formula === 'string' ? `${node.props.formula}\n` : '';
			case 'search': return typeof node.props?.content === 'string' ? node.props.content : '';
			case 'quote':
			case 'center': return `${node.children != null ? walk(node.children) : ''}\n`;
			default: return node.children != null ? walk(node.children) : '';
		}
	}).join('');

	try {
		return walk(mfm.parse(source) as SimpleMfmNode[]).replace(/\n{3,}/g, '\n\n').trim();
	} catch {
		return source.trim();
	}
}

function twemojiFileName(char: string): string {
	let codes = Array.from(char, x => x.codePointAt(0)?.toString(16));
	if (!codes.includes('200d')) codes = codes.filter(x => x !== 'fe0f');
	codes = codes.filter(x => x != null && x.length > 0);
	return codes.join('-');
}

@Injectable()
export class AnnualRecapImageService {
	private readonly twemojiDir: string;
	private readonly recapLocaleCache = new Map<string, Promise<Record<string, string>>>;
	private recapThemeCache: Promise<Record<string, string>> | null = null;

	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.driveFilesRepository)
		private driveFilesRepository: DriveFilesRepository,

		private customEmojiService: CustomEmojiService,
		private driveService: DriveService,
		private httpRequestService: HttpRequestService,
		private internalStorageService: InternalStorageService,
		private s3Service: S3Service,
	) {
		this.twemojiDir = resolve(this.config.rootDir, 'packages/backend/node_modules/@misskey-dev/emoji-assets/built/twemoji');
	}

	private async readLocaleFile(lang: string): Promise<Record<string, string>> {
		try {
			const source = await fs.readFile(resolve(this.config.rootDir, 'locales', `${lang}.yml`), 'utf8');
			const parsed = loadYaml(source) as { _annualRecap?: Record<string, unknown> } | null;
			return Object.fromEntries(Object.entries(parsed?._annualRecap ?? {})
				.filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== ''));
		} catch {
			return {};
		}
	}

	private async loadRecapLocale(lang: string | null): Promise<Record<string, string>> {
		const key = lang ?? 'ja-JP';
		const cached = this.recapLocaleCache.get(key);
		if (cached != null) return await cached;
		const promise = (async () => {
			const [ja, en, exact] = await Promise.all([
				this.readLocaleFile('ja-JP'),
				this.readLocaleFile('en-US'),
				lang == null ? Promise.resolve({}) : this.readLocaleFile(lang),
			]);
			const fallback = key === 'ja-JP' ? ja : { ...ja, ...en };
			return { ...fallback, ...exact };
		})();
		this.recapLocaleCache.set(key, promise);
		return await promise;
	}

	private async loadRecapTheme(): Promise<Record<string, string>> {
		if (this.recapThemeCache == null) {
			this.recapThemeCache = (async () => {
				try {
					const themeDir = resolve(this.config.rootDir, 'packages/frontend-shared/themes');
					const [baseSource, themeSource] = await Promise.all([
						fs.readFile(resolve(themeDir, '_dark.json5'), 'utf8'),
						fs.readFile(resolve(themeDir, 'night-pink.json5'), 'utf8'),
					]);
					return compileAnnualRecapTheme(
						JSON5.parse(baseSource) as ThemeDefinition,
						JSON5.parse(themeSource) as ThemeDefinition,
					);
				} catch {
					return FALLBACK_RECAP_THEME;
				}
			})();
		}
		return await this.recapThemeCache;
	}

	private async rasterizeImageBuffer(buffer: Buffer, width: number, height: number, fit: 'cover' | 'contain'): Promise<string> {
		const raster = await sharp(buffer)
			.rotate()
			.resize(width, height, {
				fit,
				background: { r: 0, g: 0, b: 0, alpha: 0 },
			})
			.png()
			.toBuffer();
		return `data:image/png;base64,${raster.toString('base64')}`;
	}

	private isConfiguredMediaProxyUrl(url: URL, instanceUrl: URL): boolean {
		try {
			const mediaProxyUrl = new URL(this.config.mediaProxy, instanceUrl);
			const proxyPath = mediaProxyUrl.pathname.replace(/\/$/, '');
			return url.origin === mediaProxyUrl.origin && (proxyPath === '' || url.pathname.startsWith(`${proxyPath}/`));
		} catch {
			// config.mediaProxy は常にURLだが、不正でも描画を失敗させない
			return false;
		}
	}

	private unwrapMediaProxyUrl(url: URL, instanceUrl: URL): URL {
		const innerUrl = url.searchParams.get('url');
		if (innerUrl == null) return url;

		if (this.config.videoThumbnailGenerator != null) {
			try {
				const videoThumbnailGeneratorUrl = new URL(this.config.videoThumbnailGenerator, instanceUrl);
				const generatorPath = videoThumbnailGeneratorUrl.pathname.replace(/\/$/, '');
				if (url.origin === videoThumbnailGeneratorUrl.origin && url.pathname === `${generatorPath}/thumbnail.webp`) return url;
			} catch {
				// 不正なvideoThumbnailGeneratorでも描画を失敗させない
			}
		}

		const isMediaProxy = (url.origin === instanceUrl.origin && url.pathname.startsWith('/proxy/')) || this.isConfiguredMediaProxyUrl(url, instanceUrl);
		if (!isMediaProxy) return url;

		try {
			return new URL(innerUrl, instanceUrl);
		} catch {
			return url;
		}
	}

	private decodeAccessKeyPath(pathname: string): string | null {
		try {
			return pathname.split('/').map(segment => decodeURIComponent(segment)).join('/');
		} catch {
			return null;
		}
	}

	private async findDriveFileByAccessKey(key: string): Promise<{ file: MiDriveFile; accessKey: string } | null> {
		if (key === '') return null;
		const keyMatches = [
			{ where: { webpublicAccessKey: key } },
			{ where: { thumbnailAccessKey: key } },
			{ where: { accessKey: key } },
		] as const;
		for (const match of keyMatches) {
			const file = await this.driveFilesRepository.findOne({ where: match.where });
			if (file != null) return { file, accessKey: key };
		}
		return null;
	}

	private getObjectStorageBaseUrl(instanceUrl: URL): URL | null {
		const baseUrl = this.meta.objectStorageBaseUrl
			?? (this.meta.objectStorageEndpoint != null
				? `${this.meta.objectStorageUseSSL ? 'https' : 'http'}://${this.meta.objectStorageEndpoint}${this.meta.objectStoragePort ? `:${this.meta.objectStoragePort}` : ''}/${this.meta.objectStorageBucket}`
				: null);
		if (baseUrl == null || baseUrl === '') return null;
		try {
			return new URL(baseUrl, instanceUrl);
		} catch {
			return null;
		}
	}

	private getAccessKeyForDriveFile(file: MiDriveFile, url: URL, instanceUrl: URL): string | null {
		const href = url.href;
		if (file.uri != null && href === file.uri) return file.accessKey;
		if (file.webpublicUrl != null && href === file.webpublicUrl) return file.webpublicAccessKey;
		if (file.thumbnailUrl != null && href === file.thumbnailUrl) return file.thumbnailAccessKey;
		if (href === file.url) return file.accessKey;
		if (url.origin === instanceUrl.origin && url.pathname.startsWith('/files/') && !url.pathname.startsWith('/files/download/')) {
			const key = this.decodeAccessKeyPath(url.pathname.slice('/files/'.length));
			if (key != null && key !== '') return key;
		}
		return null;
	}

	private async findDriveFileForUrl(url: URL, instanceUrl: URL, driveFileId?: string | null): Promise<{ file: MiDriveFile; accessKey: string } | null> {
		try {
			if (driveFileId != null) {
				const file = await this.driveFilesRepository.findOne({ where: { id: driveFileId } });
				if (file != null) {
					const accessKey = this.getAccessKeyForDriveFile(file, url, instanceUrl);
					if (accessKey != null) return { file, accessKey };
				}
			}

			if (url.origin === instanceUrl.origin && url.pathname.startsWith('/files/') && !url.pathname.startsWith('/files/download/')) {
				const key = this.decodeAccessKeyPath(url.pathname.slice('/files/'.length));
				if (key != null) {
					const found = await this.findDriveFileByAccessKey(key);
					if (found != null) return found;
				}
			}

			const objectStorageBaseUrl = this.getObjectStorageBaseUrl(instanceUrl);
			if (objectStorageBaseUrl != null) {
				const basePath = objectStorageBaseUrl.pathname.replace(/\/$/, '');
				if (url.origin === objectStorageBaseUrl.origin && (basePath === '' || url.pathname.startsWith(`${basePath}/`))) {
					const key = this.decodeAccessKeyPath(url.pathname.slice(basePath.length).replace(/^\/+/, ''));
					if (key != null) {
						const found = await this.findDriveFileByAccessKey(key);
						if (found != null) return found;
					}
				}
			}

			// リモート素材は uri が索引付き。webpublicUrl/thumbnailUrl/url は索引が無いので
			// 通常の描画経路では引かない（大量のフルスキャンを避ける）。
			if (url.origin !== instanceUrl.origin) {
				const file = await this.driveFilesRepository.findOne({ where: { uri: url.href, isLink: false } });
				if (file != null && file.accessKey != null) return { file, accessKey: file.accessKey };
			}
			return null;
		} catch {
			return null;
		}
	}

	private async readDriveFileBuffer(file: MiDriveFile, accessKey: string): Promise<Buffer | null> {
		if (file.isSensitive) return null;
		if (accessKey === file.accessKey && (file.size <= 0 || file.size > SOURCE_IMAGE_SIZE_LIMIT)) return null;

		if (file.storedInternal) {
			if (!/^[a-zA-Z0-9._-]+$/.test(accessKey) || accessKey === '.' || accessKey === '..') return null;
			try {
				const path = this.internalStorageService.resolvePath(accessKey);
				const stat = await fs.stat(path);
				if (stat.size <= 0 || stat.size > SOURCE_IMAGE_SIZE_LIMIT) return null;
				const buffer = await fs.readFile(path);
				return buffer.length <= SOURCE_IMAGE_SIZE_LIMIT ? buffer : null;
			} catch {
				return null;
			}
		}

		if (!this.meta.useObjectStorage || this.meta.objectStorageBucket == null) return null;
		try {
			const object = await this.s3Service.getObject(this.meta, {
				Bucket: this.meta.objectStorageBucket,
				Key: accessKey,
				Range: `bytes=0-${SOURCE_IMAGE_SIZE_LIMIT - 1}`,
			});
			if (!(object.Body instanceof Readable)) return null;
			return await readLimitedStream(object.Body, SOURCE_IMAGE_SIZE_LIMIT);
		} catch {
			return null;
		}
	}

	private async fetchRasterImage(imageUrl: string | null | undefined, width: number, height: number, fit: 'cover' | 'contain', cache: Map<string, Promise<string | null>>, driveFileId?: string | null): Promise<string | null> {
		if (imageUrl == null || imageUrl.trim() === '') return null;
		const key = `${imageUrl}:${driveFileId ?? ''}:${width}x${height}:${fit}`;
		const cached = cache.get(key);
		if (cached != null) return await cached;

		const promise = (async () => {
			try {
				const instanceUrl = new URL(this.config.url);
				const originalUrl = new URL(imageUrl, instanceUrl);
				const url = this.unwrapMediaProxyUrl(originalUrl, instanceUrl);
				if (!['http:', 'https:'].includes(url.protocol)) return null;

				const driveFile = await this.findDriveFileForUrl(url, instanceUrl, driveFileId);
				if (driveFile != null) {
					if (driveFile.file.isSensitive) return null;
					const storedBuffer = await this.readDriveFileBuffer(driveFile.file, driveFile.accessKey);
					if (storedBuffer != null) {
						return await this.rasterizeImageBuffer(storedBuffer, width, height, fit);
					}
				}

				// 外部media proxy向けのURLは、保存済み素材から解決できない場合でもproxy経由で取得する。
				// 同一オリジンの/proxyは再帰防止のため展開後のURLだけを使う。
				const fetchUrl = url.href !== originalUrl.href && originalUrl.origin !== instanceUrl.origin && this.isConfiguredMediaProxyUrl(originalUrl, instanceUrl)
					? originalUrl
					: url;
				const response = await this.httpRequestService.send(fetchUrl.href, {
					timeout: 3500,
					size: SOURCE_IMAGE_SIZE_LIMIT,
					isLocalAddressAllowed: fetchUrl.origin === instanceUrl.origin,
				}, {
					throwErrorWhenResponseNotOk: true,
				});
				const contentType = response.headers.get('content-type') ?? '';
				if (!contentType.startsWith('image/') && contentType !== 'application/octet-stream') {
					discardResponseBody(response);
					return null;
				}
				const buffer = Buffer.from(await response.arrayBuffer());
				return await this.rasterizeImageBuffer(buffer, width, height, fit);
			} catch {
				return null;
			}
		})();
		cache.set(key, promise);
		return await promise;
	}

	private async resolveCustomEmojiUrl(reaction: string): Promise<string | null> {
		const match = /^:([a-zA-Z0-9_-]+)(?:@([\w.-]+))?:$/.exec(reaction);
		if (match == null) return null;
		const [, name, host] = match;
		if (host == null || host === '.') {
			const localEmojis = await this.customEmojiService.localEmojisCache.fetch();
			const emoji = localEmojis.get(name);
			return emoji?.publicUrl || emoji?.originalUrl || null;
		}
		return await this.customEmojiService.populateEmoji(`${name}@${host}`, null);
	}

	private async reactionImage(reaction: string, cache: Map<string, Promise<string | null>>): Promise<string | null> {
		if (reaction.startsWith(':')) {
			const url = await this.resolveCustomEmojiUrl(reaction);
			return await this.fetchRasterImage(url, 28, 28, 'contain', cache);
		}

		try {
			const fileName = twemojiFileName(reaction);
			const raster = await sharp(resolve(this.twemojiDir, `${fileName}.svg`))
				.resize(28, 28, { fit: 'contain' })
				.png()
				.toBuffer();
			return `data:image/png;base64,${raster.toString('base64')}`;
		} catch {
			return null;
		}
	}

	private imageElement(key: string, data: string, x: number, y: number, width: number, height: number, radius: number): string {
		return [
			`<clipPath id="clip-${key}"><rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}"/></clipPath>`,
			`<image href="${data}" x="${x}" y="${y}" width="${width}" height="${height}" clip-path="url(#clip-${key})"/>`,
		].join('');
	}

	private avatarElement(key: string, data: string | null, x: number, y: number, size: number, label: string, colors: RecapColors): string {
		if (data != null) {
			return [
				`<clipPath id="avatar-${key}"><circle cx="${x + size / 2}" cy="${y + size / 2}" r="${size / 2}"/></clipPath>`,
				`<image href="${data}" x="${x}" y="${y}" width="${size}" height="${size}" clip-path="url(#avatar-${key})"/>`,
			].join('');
		}
		return [
			`<circle cx="${x + size / 2}" cy="${y + size / 2}" r="${size / 2}" fill="${colors.panelHighlight}"/>`,
			textElement(x + size / 2, y + size / 2 + 5, Array.from(label)[0] ?? '?', 14, colors.textStrong, 700, 'middle'),
		].join('');
	}

	private chartBars(values: number[], x: number, y: number, width: number, height: number, color: string, colors: RecapColors, labelEvery = 1): string {
		const max = Math.max(1, ...values);
		const gap = values.length > 12 ? 3 : 5;
		const barWidth = Math.max(2, (width - 20 - gap * (values.length - 1)) / values.length);
		const parts: string[] = [roundedRect(x, y, width, height, 12, colors.inset)];
		const bottom = y + height - 24;
		const usableHeight = height - 42;
		for (const [index, count] of values.entries()) {
			const barHeight = count === 0 ? 2 : Math.max(4, usableHeight * count / max);
			const barX = x + 10 + index * (barWidth + gap);
			parts.push(`<rect x="${barX}" y="${bottom - barHeight}" width="${barWidth}" height="${barHeight}" rx="${Math.min(3, barWidth / 2)}" fill="${color}" fill-opacity="${count === 0 ? 0.18 : 0.9}"/>`);
			if (index % labelEvery === 0 || index === values.length - 1) {
				parts.push(textElement(barX + barWidth / 2, y + height - 7, String(index + (values.length === 12 ? 1 : 0)), 9, colors.textMuted, 400, 'middle'));
			}
		}
		return parts.join('');
	}

	private reactionList(title: string, rankings: Ranking[], images: Map<string, string | null>, x: number, y: number, width: number, colors: RecapColors): string {
		const parts = [textElement(x, y, title, 14, colors.text, 700)];
		for (const [index, ranking] of rankings.slice(0, 5).entries()) {
			const itemX = x + index * Math.max(70, width / 5);
			const image = images.get(ranking.name);
			if (image != null) {
				parts.push(`<image href="${image}" x="${itemX}" y="${y + 12}" width="24" height="24"/>`);
			} else {
				parts.push(`<circle cx="${itemX + 12}" cy="${y + 24}" r="12" fill="${colors.panelHighlight}"/>`);
				parts.push(textElement(itemX + 12, y + 29, '?', 12, colors.textStrong, 700, 'middle'));
			}
			parts.push(textElement(itemX + 30, y + 30, `×${ranking.count}`, 12, colors.textStrong, 700));
		}
		return parts.join('');
	}

	private highlightCard(input: {
		key: string;
		title: string;
		count: number;
		note: Packed<'Note'>;
		x: number;
		y: number;
		width: number;
		height: number;
		avatar: string | null;
		media: string | null;
		noTextLabel: string;
		cwHiddenLabel: string;
		sensitiveMediaHiddenTemplate: string;
		mediaCountTemplate: string;
		colors: RecapColors;
	}): string {
		const { note } = input;
		const parts = [
			roundedRect(input.x, input.y, input.width, input.height, 16, input.colors.panel),
			textElement(input.x + 14, input.y + 24, `${input.title} ×${input.count}`, 13, input.colors.accent, 700),
		];
		const userName = note.user.name ?? note.user.username;
		const acct = `@${note.user.username}${note.user.host != null ? `@${note.user.host}` : ''}`;
		parts.push(this.avatarElement(input.key, input.avatar, input.x + 14, input.y + 38, 32, userName, input.colors));
		parts.push(textElement(input.x + 54, input.y + 53, truncateUnits(userName, (input.width - 76) / 12), 12, input.colors.textStrong, 700));
		parts.push(textElement(input.x + 54, input.y + 68, truncateUnits(acct, (input.width - 76) / 10), 10, input.colors.textMuted));

		const source = note.cw ?? note.text ?? '';
		const plain = plainMfmText(source);
		const lines = wrapUnits(plain === '' ? input.noTextLabel : plain, (input.width - 28) / 12.5, note.cw == null ? 4 : 3);
		for (const [index, line] of lines.entries()) {
			parts.push(textElement(input.x + 14, input.y + 94 + index * 17, line, 12.5, note.cw == null ? input.colors.text : input.colors.textMuted));
		}
		if (note.cw != null) {
			parts.push(textElement(input.x + 14, input.y + 145, input.cwHiddenLabel, 10, input.colors.textMuted));
		}

		if (input.media != null) {
			parts.push(this.imageElement(`media-${input.key}`, input.media, input.x + 14, input.y + input.height - 82, 116, 68, 10));
		} else if (note.cw == null && (note.files?.length ?? 0) > 0) {
			const files = note.files!;
			const sensitiveCount = files.filter(file => file.isSensitive).length;
			const template = sensitiveCount > 0 ? input.sensitiveMediaHiddenTemplate : input.mediaCountTemplate;
			const label = template.replace('{count}', String(sensitiveCount > 0 ? sensitiveCount : files.length));
			parts.push(roundedRect(input.x + 14, input.y + input.height - 82, 116, 68, 10, input.colors.inset));
			parts.push(textElement(input.x + 72, input.y + input.height - 42, truncateUnits(label, 11), 11, input.colors.textMuted, 700, 'middle'));
		}

		const hasMediaSlot = input.media != null || (note.cw == null && (note.files?.length ?? 0) > 0);
		const footerX = hasMediaSlot ? input.x + 142 : input.x + 14;
		const footerWidth = input.x + input.width - 14 - footerX;
		const footerY = input.y + input.height - 78;
		const canShowContent = note.cw == null;
		const allPollChoices = canShowContent ? (note.poll?.choices ?? []) : [];
		const pollChoices = [...allPollChoices].sort((a, b) => b.votes - a.votes).slice(0, 3);

		const hasQuote = canShowContent && note.renote != null && footerWidth >= 120;
		const compactQuote = hasQuote && pollChoices.length > 0;
		if (compactQuote && note.renote != null) {
			const quoteName = note.renote.user.name ?? note.renote.user.username;
			const quoteSource = note.renote.cw ?? note.renote.text ?? '';
			const quoteText = plainMfmText(quoteSource) || input.noTextLabel;
			parts.push(roundedRect(footerX, footerY, footerWidth, 17, 6, input.colors.inset));
			parts.push(textElement(footerX + 6, footerY + 12, truncateUnits(`${quoteName}: ${quoteText}`, (footerWidth - 12) / 9.5), 9.5, input.colors.textMuted));
		}

		if (pollChoices.length > 0 && footerWidth >= 120) {
			const totalVotes = allPollChoices.reduce((total, choice) => total + choice.votes, 0);
			const firstRowY = footerY + (compactQuote ? 30 : 13);
			const rowStep = compactQuote ? 17 : 20;
			for (const [index, choice] of pollChoices.entries()) {
				const rowY = firstRowY + index * rowStep;
				const ratio = totalVotes > 0 ? choice.votes / totalVotes : 0;
				parts.push(roundedRect(footerX, rowY - 11, footerWidth, 16, 6, input.colors.inset));
				if (ratio > 0) {
					parts.push(roundedRect(footerX, rowY - 11, Math.max(4, footerWidth * ratio), 16, 6, input.colors.accentSoft));
				}
				parts.push(textElement(footerX + 7, rowY + 1, truncateUnits(plainMfmText(choice.text), (footerWidth - 58) / 10), 10, input.colors.text));
				parts.push(textElement(footerX + footerWidth - 7, rowY + 1, String(choice.votes), 10, input.colors.textMuted, 700, 'end'));
			}
		}

		if (hasQuote && !compactQuote && note.renote != null) {
			const quoteName = note.renote.user.name ?? note.renote.user.username;
			const quoteSource = note.renote.cw ?? note.renote.text ?? '';
			const quoteLines = wrapUnits(plainMfmText(quoteSource) || input.noTextLabel, (footerWidth - 20) / 10.5, 2);
			parts.push(roundedRect(footerX, footerY, footerWidth, 62, 10, input.colors.inset));
			parts.push(textElement(footerX + 10, footerY + 17, truncateUnits(quoteName, (footerWidth - 20) / 10), 10, input.colors.textMuted, 700));
			for (const [index, line] of quoteLines.entries()) {
				parts.push(textElement(footerX + 10, footerY + 35 + index * 15, line, 10.5, input.colors.textMuted));
			}
		}
		return parts.join('');
	}

	public async render(input: RenderImageInput): Promise<Buffer> {
		const [recapLocale, jaRecapLocale, recapTheme] = await Promise.all([
			this.loadRecapLocale(input.lang),
			this.loadRecapLocale('ja-JP'),
			this.loadRecapTheme(),
		]);
		const colors = createRecapColors(recapTheme);
		const t = (key: string): string => recapLocale[key] ?? jaRecapLocale[key] ?? key;
		const cache = new Map<string, Promise<string | null>>();
		const stats = input.stats;
		const userName = input.user.name ?? input.user.username;
		const userAcct = `@${input.user.username}`;
		const mediaUrl = (note: Packed<'Note'> | null) => {
			if (note?.cw != null) return null;
			const file = note?.files?.find(candidate => !candidate.isSensitive && (candidate.type.startsWith('image/') || candidate.type.startsWith('video/')));
			if (file == null) return null;
			const url = file.type.startsWith('video/') ? file.thumbnailUrl ?? null : file.thumbnailUrl ?? file.url ?? null;
			return url == null ? null : { url, fileId: file.id };
		};
		const avatarUrl = (note: Packed<'Note'> | null) => {
			if (note == null) return null;
			if (note.user.id === input.user.id) return { url: input.avatarFileUrl ?? note.user.avatarUrl, fileId: input.avatarFileId ?? null };
			return { url: note.user.avatarUrl, fileId: null };
		};
		const accountAvatar = { url: input.avatarFileUrl ?? input.user.avatarUrl, fileId: input.avatarFileId ?? null };
		const mostRenotedAvatarSource = avatarUrl(stats.mostRenoted);
		const mostReactedAvatarSource = avatarUrl(stats.mostReacted);
		const mostRepliedAvatarSource = avatarUrl(stats.mostReplied);
		const mostRenotedMediaSource = mediaUrl(stats.mostRenoted);
		const mostReactedMediaSource = mediaUrl(stats.mostReacted);
		const mostRepliedMediaSource = mediaUrl(stats.mostReplied);

		const [userAvatar, mostRenotedAvatar, mostReactedAvatar, mostRepliedAvatar, mostRenotedMedia, mostReactedMedia, mostRepliedMedia] = await Promise.all([
			this.fetchRasterImage(accountAvatar.url, 52, 52, 'cover', cache, accountAvatar.fileId),
			this.fetchRasterImage(mostRenotedAvatarSource?.url, 32, 32, 'cover', cache, mostRenotedAvatarSource?.fileId),
			this.fetchRasterImage(mostReactedAvatarSource?.url, 32, 32, 'cover', cache, mostReactedAvatarSource?.fileId),
			this.fetchRasterImage(mostRepliedAvatarSource?.url, 32, 32, 'cover', cache, mostRepliedAvatarSource?.fileId),
			this.fetchRasterImage(mostRenotedMediaSource?.url, 116, 68, 'cover', cache, mostRenotedMediaSource?.fileId),
			this.fetchRasterImage(mostReactedMediaSource?.url, 116, 68, 'cover', cache, mostReactedMediaSource?.fileId),
			this.fetchRasterImage(mostRepliedMediaSource?.url, 116, 68, 'cover', cache, mostRepliedMediaSource?.fileId),
		]);

		const reactionNames = [...new Set([...stats.reactions, ...stats.receivedReactions].slice(0, 10).map(ranking => ranking.name))];
		const reactionImages = new Map<string, string | null>(await Promise.all(reactionNames.map(async name => [name, await this.reactionImage(name, cache)] as const)));

		const busiestDay = stats.busiestDay == null ? null : `${stats.busiestDay.month}/${stats.busiestDay.day} ×${stats.busiestDay.count}`;
		let mostActiveHour: { hour: number; count: number } | null = null;
		for (const [hour, count] of stats.hourlyPosts.entries()) {
			if (mostActiveHour == null || count > mostActiveHour.count) mostActiveHour = { hour, count };
		}
		const mostActiveHourText = mostActiveHour == null || mostActiveHour.count === 0
			? null
			: t('mostActiveHourValue').replace('{hour}', String(mostActiveHour.hour)).replace('{count}', String(mostActiveHour.count));

		const parts: string[] = [
			`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">`,
			'<defs>',
			`<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${colors.background}"/><stop offset="1" stop-color="${colors.backgroundEnd}"/></linearGradient>`,
			`<linearGradient id="header" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${colors.accentDarken}" stop-opacity="0.42"/><stop offset="1" stop-color="${colors.secondaryAccent}" stop-opacity="0.32"/></linearGradient>`,
			'</defs>',
			`<rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg)"/>`,
			roundedRect(24, 24, WIDTH - 48, 96, 20, 'url(#header)'),
			textElement(46, 63, t('title'), 20, colors.textStrong, 800),
			textElement(46, 102, String(input.year), 42, colors.accentLighten, 900),
			this.avatarElement('account', userAvatar, WIDTH - 300, 48, 52, userName, colors),
			textElement(WIDTH - 236, 72, truncateUnits(userName, 18), 16, colors.textStrong, 700),
			textElement(WIDTH - 236, 94, truncateUnits(userAcct, 24), 12, colors.textMuted),
		];

		// 左列: 主要指標と月別投稿数
		parts.push(roundedRect(24, 136, 350, 300, 16, colors.panel));
		const metrics = [
			[t('posts'), stats.notesCount],
			[t('activeDays'), stats.activeDays],
			[t('longestStreak'), stats.longestStreak],
			[t('reactionsReceived'), stats.totalReceivedReactions],
		] as const;
		for (const [index, [label, value]] of metrics.entries()) {
			const metricX = 42 + (index % 2) * 160;
			const metricY = 158 + Math.floor(index / 2) * 72;
			parts.push(roundedRect(metricX, metricY, 142, 58, 12, colors.inset));
			parts.push(textElement(metricX + 12, metricY + 28, String(value), 22, colors.textStrong, 800));
			parts.push(textElement(metricX + 12, metricY + 47, label, 10.5, colors.textMuted));
		}
		parts.push(textElement(42, 314, t('monthlyPosts'), 13, colors.text, 700));
		parts.push(this.chartBars(stats.months, 42, 324, 314, 96, colors.accent, colors, 1));

		// 右列: リアクション、時間帯、小さな facts
		parts.push(roundedRect(390, 136, 866, 300, 16, colors.panel));
		parts.push(this.reactionList(t('reactionsGiven'), stats.reactions, reactionImages, 412, 164, 390, colors));
		parts.push(this.reactionList(t('reactionsReceived'), stats.receivedReactions, reactionImages, 842, 164, 390, colors));
		parts.push(textElement(412, 240, t('hourlyPosts'), 13, colors.text, 700));
		parts.push(this.chartBars(stats.hourlyPosts, 412, 250, 552, 142, colors.secondaryAccent, colors, 6));

		const factX = 986;
		const factRows = [
			stats.busiestDay == null ? null : [t('busiestDay'), busiestDay!],
			mostActiveHourText == null ? null : [t('mostActiveHour'), mostActiveHourText],
			stats.tag == null ? null : [t('topTag'), `#${stats.tag.name} ×${stats.tag.count}`],
		].filter((row): row is [string, string] => row != null);
		for (const [index, [label, value]] of factRows.slice(0, 4).entries()) {
			const rowY = 250 + index * 36;
			parts.push(roundedRect(factX, rowY, 244, 29, 9, colors.inset));
			parts.push(textElement(factX + 10, rowY + 19, truncateUnits(label, 12), 10, colors.textMuted));
			parts.push(textElement(factX + 234, rowY + 19, truncateUnits(value, 14), 11, colors.textStrong, 700, 'end'));
		}

		const highlights = [
			stats.mostRenoted == null ? null : {
				key: 'renoted',
				title: t('mostRenoted'),
				count: stats.mostRenoted.renoteCount,
				note: stats.mostRenoted,
				avatar: mostRenotedAvatar,
				media: mostRenotedMedia,
			},
			stats.mostReacted == null ? null : {
				key: 'reacted',
				title: t('mostReacted'),
				count: stats.mostReacted.reactionCount,
				note: stats.mostReacted,
				avatar: mostReactedAvatar,
				media: mostReactedMedia,
			},
			stats.mostReplied == null ? null : {
				key: 'replied',
				title: t('mostReplied'),
				count: stats.mostReplied.repliesCount,
				note: stats.mostReplied,
				avatar: mostRepliedAvatar,
				media: mostRepliedMedia,
			},
		].filter((highlight): highlight is NonNullable<typeof highlight> => highlight != null);

		if (highlights.length > 0) {
			const gap = 12;
			const cardWidth = (WIDTH - 48 - gap * (highlights.length - 1)) / highlights.length;
			for (const [index, highlight] of highlights.entries()) {
				parts.push(this.highlightCard({
					...highlight,
					x: 24 + index * (cardWidth + gap),
					y: 452,
					width: cardWidth,
					height: 244,
					noTextLabel: t('noTextContent'),
					cwHiddenLabel: t('cwContentHidden'),
					sensitiveMediaHiddenTemplate: t('sensitiveMediaHidden'),
					mediaCountTemplate: t('mediaCount'),
					colors,
				}));
			}
		} else {
			parts.push(roundedRect(24, 452, WIDTH - 48, 244, 16, colors.panel));
			parts.push(textElement(WIDTH / 2, 580, t('empty'), 18, colors.textMuted, 700, 'middle'));
		}

		parts.push('</svg>');
		return await sharp(Buffer.from(parts.join(''))).png().toBuffer();
	}

	@bindThis
	public async generate(input: RenderImageInput): Promise<MiDriveFile> {
		const png = await this.render(input);
		const [path, cleanup] = await createTemp();
		try {
			await fs.writeFile(path, png);
			const recapLocale = await this.loadRecapLocale(input.lang);
			const captionTemplate = recapLocale.imageCaption ?? 'Annual recap {year}';
			const caption = captionTemplate.replace('{year}', String(input.year)).slice(0, 512);
			return await this.driveService.addFile({
				user: input.user,
				path,
				name: `annual-recap-${input.year}.png`,
				comment: caption,
				sensitive: input.includeFollowers,
				force: true,
			});
		} finally {
			cleanup();
		}
	}
}
