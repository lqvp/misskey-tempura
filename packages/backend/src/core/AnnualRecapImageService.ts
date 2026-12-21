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
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import type { MiUser } from '@/models/User.js';
import type { MiDriveFile } from '@/models/DriveFile.js';
import type { MiMeta } from '@/models/Meta.js';
import type { DriveFilesRepository } from '@/models/_.js';
import type { Packed } from '@/misc/json-schema.js';
import { CustomEmojiService } from '@/core/CustomEmojiService.js';
import { DriveService } from '@/core/DriveService.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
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

type RenderImageInput = {
	user: MiUser;
	stats: AnnualRecapImageStats;
	year: number;
	includeFollowers: boolean;
	lang: string | null;
	avatarFileUrl?: string | null;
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
			return { ...ja, ...en, ...exact };
		})();
		this.recapLocaleCache.set(key, promise);
		return await promise;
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

	private async findDriveFileForUrl(url: URL, instanceUrl: URL): Promise<{ file: MiDriveFile; accessKey: string } | null> {
		try {
			const href = url.href;
			const directMatches = [
				{ where: { webpublicUrl: href }, accessKey: (file: MiDriveFile) => file.webpublicAccessKey },
				{ where: { thumbnailUrl: href }, accessKey: (file: MiDriveFile) => file.thumbnailAccessKey },
				{ where: { url: href }, accessKey: (file: MiDriveFile) => file.accessKey },
				{ where: { uri: href }, accessKey: (file: MiDriveFile) => file.accessKey },
			] as const;
			for (const match of directMatches) {
				const file = await this.driveFilesRepository.findOne({ where: match.where });
				const accessKey = file == null ? null : match.accessKey(file);
				if (file != null && accessKey != null) return { file, accessKey };
			}

			if (url.origin !== instanceUrl.origin || !url.pathname.startsWith('/files/') || url.pathname.startsWith('/files/download/')) return null;
			const accessKey = this.decodeAccessKeyPath(url.pathname.slice('/files/'.length));
			if (accessKey == null || accessKey === '') return null;
			const keyMatches = [
				{ where: { webpublicAccessKey: accessKey } },
				{ where: { thumbnailAccessKey: accessKey } },
				{ where: { accessKey } },
			] as const;
			for (const match of keyMatches) {
				const file = await this.driveFilesRepository.findOne({ where: match.where });
				if (file != null) return { file, accessKey };
			}
			return null;
		} catch {
			return null;
		}
	}

	private async readDriveFileBuffer(file: MiDriveFile, accessKey: string): Promise<Buffer | null> {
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

	private async fetchRasterImage(imageUrl: string | null | undefined, width: number, height: number, fit: 'cover' | 'contain', cache: Map<string, Promise<string | null>>): Promise<string | null> {
		if (imageUrl == null || imageUrl.trim() === '') return null;
		const key = `${imageUrl}:${width}x${height}:${fit}`;
		const cached = cache.get(key);
		if (cached != null) return await cached;

		const promise = (async () => {
			try {
				const instanceUrl = new URL(this.config.url);
				const originalUrl = new URL(imageUrl, instanceUrl);
				const url = this.unwrapMediaProxyUrl(originalUrl, instanceUrl);
				if (!['http:', 'https:'].includes(url.protocol)) return null;

				const driveFile = await this.findDriveFileForUrl(url, instanceUrl);
				if (driveFile != null) {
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
				if (!contentType.startsWith('image/') && contentType !== 'application/octet-stream') return null;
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

	private avatarElement(key: string, data: string | null, x: number, y: number, size: number, label: string): string {
		if (data != null) {
			return [
				`<clipPath id="avatar-${key}"><circle cx="${x + size / 2}" cy="${y + size / 2}" r="${size / 2}"/></clipPath>`,
				`<image href="${data}" x="${x}" y="${y}" width="${size}" height="${size}" clip-path="url(#avatar-${key})"/>`,
			].join('');
		}
		return [
			`<circle cx="${x + size / 2}" cy="${y + size / 2}" r="${size / 2}" fill="#3a3a46"/>`,
			textElement(x + size / 2, y + size / 2 + 5, Array.from(label)[0] ?? '?', 14, '#f5f5f5', 700, 'middle'),
		].join('');
	}

	private chartBars(values: number[], x: number, y: number, width: number, height: number, color: string, labelEvery = 1): string {
		const max = Math.max(1, ...values);
		const gap = values.length > 12 ? 3 : 5;
		const barWidth = Math.max(2, (width - 20 - gap * (values.length - 1)) / values.length);
		const parts: string[] = [roundedRect(x, y, width, height, 12, '#ffffff', 0.035)];
		const bottom = y + height - 24;
		const usableHeight = height - 42;
		for (const [index, count] of values.entries()) {
			const barHeight = count === 0 ? 2 : Math.max(4, usableHeight * count / max);
			const barX = x + 10 + index * (barWidth + gap);
			parts.push(`<rect x="${barX}" y="${bottom - barHeight}" width="${barWidth}" height="${barHeight}" rx="${Math.min(3, barWidth / 2)}" fill="${color}" fill-opacity="${count === 0 ? 0.18 : 0.9}"/>`);
			if (index % labelEvery === 0 || index === values.length - 1) {
				parts.push(textElement(barX + barWidth / 2, y + height - 7, String(index + (values.length === 12 ? 1 : 0)), 9, '#8f94a3', 400, 'middle'));
			}
		}
		return parts.join('');
	}

	private reactionList(title: string, rankings: Ranking[], images: Map<string, string | null>, x: number, y: number, width: number): string {
		const parts = [textElement(x, y, title, 14, '#c8ccd6', 700)];
		for (const [index, ranking] of rankings.slice(0, 5).entries()) {
			const itemX = x + index * Math.max(70, width / 5);
			const image = images.get(ranking.name);
			if (image != null) {
				parts.push(`<image href="${image}" x="${itemX}" y="${y + 12}" width="24" height="24"/>`);
			} else {
				parts.push(`<circle cx="${itemX + 12}" cy="${y + 24}" r="12" fill="#3a3a46"/>`);
				parts.push(textElement(itemX + 12, y + 29, '?', 12, '#f5f5f5', 700, 'middle'));
			}
			parts.push(textElement(itemX + 30, y + 30, `×${ranking.count}`, 12, '#f5f5f5', 700));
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
	}): string {
		const { note } = input;
		const parts = [
			roundedRect(input.x, input.y, input.width, input.height, 16, '#22222c', 0.96),
			textElement(input.x + 14, input.y + 24, `${input.title} ×${input.count}`, 13, '#f0b45a', 700),
		];
		const userName = note.user.name ?? note.user.username;
		const acct = `@${note.user.username}${note.user.host != null ? `@${note.user.host}` : ''}`;
		parts.push(this.avatarElement(input.key, input.avatar, input.x + 14, input.y + 38, 32, userName));
		parts.push(textElement(input.x + 54, input.y + 53, truncateUnits(userName, (input.width - 76) / 12), 12, '#f5f5f5', 700));
		parts.push(textElement(input.x + 54, input.y + 68, truncateUnits(acct, (input.width - 76) / 10), 10, '#8f94a3'));

		const source = note.cw ?? note.text ?? '';
		const plain = plainMfmText(source);
		const lines = wrapUnits(plain === '' ? input.noTextLabel : plain, (input.width - 28) / 12.5, note.cw == null ? 4 : 3);
		for (const [index, line] of lines.entries()) {
			parts.push(textElement(input.x + 14, input.y + 94 + index * 17, line, 12.5, note.cw == null ? '#e7e9ef' : '#c8ccd6'));
		}
		if (note.cw != null) {
			parts.push(textElement(input.x + 14, input.y + 145, input.cwHiddenLabel, 10, '#8f94a3'));
		}

		if (input.media != null) {
			parts.push(this.imageElement(`media-${input.key}`, input.media, input.x + 14, input.y + input.height - 82, 116, 68, 10));
		} else if (note.cw == null && (note.files?.length ?? 0) > 0) {
			const files = note.files!;
			const sensitiveCount = files.filter(file => file.isSensitive).length;
			const template = sensitiveCount > 0 ? input.sensitiveMediaHiddenTemplate : input.mediaCountTemplate;
			const label = template.replace('{count}', String(sensitiveCount > 0 ? sensitiveCount : files.length));
			parts.push(roundedRect(input.x + 14, input.y + input.height - 82, 116, 68, 10, '#ffffff', 0.06));
			parts.push(textElement(input.x + 72, input.y + input.height - 42, truncateUnits(label, 11), 11, '#8f94a3', 700, 'middle'));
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
			parts.push(roundedRect(footerX, footerY, footerWidth, 17, 6, '#ffffff', 0.045));
			parts.push(textElement(footerX + 6, footerY + 12, truncateUnits(`${quoteName}: ${quoteText}`, (footerWidth - 12) / 9.5), 9.5, '#c8ccd6'));
		}

		if (pollChoices.length > 0 && footerWidth >= 120) {
			const totalVotes = allPollChoices.reduce((total, choice) => total + choice.votes, 0);
			const firstRowY = footerY + (compactQuote ? 30 : 13);
			const rowStep = compactQuote ? 17 : 20;
			for (const [index, choice] of pollChoices.entries()) {
				const rowY = firstRowY + index * rowStep;
				const ratio = totalVotes > 0 ? choice.votes / totalVotes : 0;
				parts.push(roundedRect(footerX, rowY - 11, footerWidth, 16, 6, '#ffffff', 0.045));
				if (ratio > 0) {
					parts.push(roundedRect(footerX, rowY - 11, Math.max(4, footerWidth * ratio), 16, 6, '#78a7ff', 0.24));
				}
				parts.push(textElement(footerX + 7, rowY + 1, truncateUnits(plainMfmText(choice.text), (footerWidth - 58) / 10), 10, '#e7e9ef'));
				parts.push(textElement(footerX + footerWidth - 7, rowY + 1, String(choice.votes), 10, '#c8ccd6', 700, 'end'));
			}
		}

		if (hasQuote && !compactQuote && note.renote != null) {
			const quoteName = note.renote.user.name ?? note.renote.user.username;
			const quoteSource = note.renote.cw ?? note.renote.text ?? '';
			const quoteLines = wrapUnits(plainMfmText(quoteSource) || input.noTextLabel, (footerWidth - 20) / 10.5, 2);
			parts.push(roundedRect(footerX, footerY, footerWidth, 62, 10, '#ffffff', 0.045));
			parts.push(textElement(footerX + 10, footerY + 17, truncateUnits(quoteName, (footerWidth - 20) / 10), 10, '#8f94a3', 700));
			for (const [index, line] of quoteLines.entries()) {
				parts.push(textElement(footerX + 10, footerY + 35 + index * 15, line, 10.5, '#c8ccd6'));
			}
		}
		return parts.join('');
	}

	private async render(input: RenderImageInput): Promise<Buffer> {
		const recapLocale = await this.loadRecapLocale(input.lang);
		const jaRecapLocale = await this.loadRecapLocale('ja-JP');
		const t = (key: string): string => recapLocale[key] ?? jaRecapLocale[key] ?? key;
		const cache = new Map<string, Promise<string | null>>();
		const stats = input.stats;
		const userName = input.user.name ?? input.user.username;
		const userAcct = `@${input.user.username}`;
		const mediaUrl = (note: Packed<'Note'> | null) => {
			if (note?.cw != null) return null;
			const file = note?.files?.find(candidate => !candidate.isSensitive && (candidate.type.startsWith('image/') || candidate.type.startsWith('video/')));
			if (file == null) return null;
			if (file.type.startsWith('video/')) return file.thumbnailUrl ?? null;
			return file.thumbnailUrl ?? file.url ?? null;
		};
		const avatarUrl = (note: Packed<'Note'> | null) => {
			if (note == null) return null;
			if (note.user.id === input.user.id) return input.avatarFileUrl ?? note.user.avatarUrl;
			return note.user.avatarUrl;
		};
		const accountAvatarUrl = input.avatarFileUrl ?? input.user.avatarUrl;

		const [userAvatar, mostRenotedAvatar, mostReactedAvatar, mostRepliedAvatar, mostRenotedMedia, mostReactedMedia, mostRepliedMedia] = await Promise.all([
			this.fetchRasterImage(accountAvatarUrl, 52, 52, 'cover', cache),
			this.fetchRasterImage(avatarUrl(stats.mostRenoted), 32, 32, 'cover', cache),
			this.fetchRasterImage(avatarUrl(stats.mostReacted), 32, 32, 'cover', cache),
			this.fetchRasterImage(avatarUrl(stats.mostReplied), 32, 32, 'cover', cache),
			this.fetchRasterImage(mediaUrl(stats.mostRenoted), 116, 68, 'cover', cache),
			this.fetchRasterImage(mediaUrl(stats.mostReacted), 116, 68, 'cover', cache),
			this.fetchRasterImage(mediaUrl(stats.mostReplied), 116, 68, 'cover', cache),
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
			'<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#17171f"/><stop offset="1" stop-color="#101018"/></linearGradient>',
			'<linearGradient id="header" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#392b24"/><stop offset="1" stop-color="#293042"/></linearGradient>',
			'</defs>',
			`<rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg)"/>`,
			roundedRect(24, 24, WIDTH - 48, 96, 20, 'url(#header)'),
			textElement(46, 63, t('title'), 20, '#f5f5f5', 800),
			textElement(46, 102, String(input.year), 42, '#f0b45a', 900),
			this.avatarElement('account', userAvatar, WIDTH - 300, 48, 52, userName),
			textElement(WIDTH - 236, 72, truncateUnits(userName, 18), 16, '#f5f5f5', 700),
			textElement(WIDTH - 236, 94, truncateUnits(userAcct, 24), 12, '#b7bbc7'),
		];

		// 左列: 主要指標と月別投稿数
		parts.push(roundedRect(24, 136, 350, 300, 16, '#202029', 0.94));
		const metrics = [
			[t('posts'), stats.notesCount],
			[t('activeDays'), stats.activeDays],
			[t('longestStreak'), stats.longestStreak],
			[t('reactionsReceived'), stats.totalReceivedReactions],
		] as const;
		for (const [index, [label, value]] of metrics.entries()) {
			const metricX = 42 + (index % 2) * 160;
			const metricY = 158 + Math.floor(index / 2) * 72;
			parts.push(roundedRect(metricX, metricY, 142, 58, 12, '#ffffff', 0.045));
			parts.push(textElement(metricX + 12, metricY + 28, String(value), 22, '#f5f5f5', 800));
			parts.push(textElement(metricX + 12, metricY + 47, label, 10.5, '#9da2b0'));
		}
		parts.push(textElement(42, 314, t('monthlyPosts'), 13, '#c8ccd6', 700));
		parts.push(this.chartBars(stats.months, 42, 324, 314, 96, '#f0b45a', 1));

		// 右列: リアクション、時間帯、小さな facts
		parts.push(roundedRect(390, 136, 866, 300, 16, '#202029', 0.94));
		parts.push(this.reactionList(t('reactionsGiven'), stats.reactions, reactionImages, 412, 164, 390));
		parts.push(this.reactionList(t('reactionsReceived'), stats.receivedReactions, reactionImages, 842, 164, 390));
		parts.push(textElement(412, 240, t('hourlyPosts'), 13, '#c8ccd6', 700));
		parts.push(this.chartBars(stats.hourlyPosts, 412, 250, 552, 142, '#78a7ff', 6));

		const factX = 986;
		const factRows = [
			stats.busiestDay == null ? null : [t('busiestDay'), busiestDay!],
			mostActiveHourText == null ? null : [t('mostActiveHour'), mostActiveHourText],
			stats.tag == null ? null : [t('topTag'), `#${stats.tag.name} ×${stats.tag.count}`],
		].filter((row): row is [string, string] => row != null);
		for (const [index, [label, value]] of factRows.slice(0, 4).entries()) {
			const rowY = 250 + index * 36;
			parts.push(roundedRect(factX, rowY, 244, 29, 9, '#ffffff', 0.045));
			parts.push(textElement(factX + 10, rowY + 19, truncateUnits(label, 12), 10, '#8f94a3'));
			parts.push(textElement(factX + 234, rowY + 19, truncateUnits(value, 14), 11, '#f5f5f5', 700, 'end'));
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
				}));
			}
		} else {
			parts.push(roundedRect(24, 452, WIDTH - 48, 244, 16, '#202029', 0.94));
			parts.push(textElement(WIDTH / 2, 580, t('empty'), 18, '#8f94a3', 700, 'middle'));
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
