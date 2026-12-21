/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Readable } from 'node:stream';
import type { MiMeta } from '@/models/Meta.js';
import type { DriveFilesRepository } from '@/models/_.js';
import type { MiDriveFile } from '@/models/DriveFile.js';
import { contentDisposition } from '@/misc/content-disposition.js';
import { InternalStorageService } from '@/core/InternalStorageService.js';
import { S3Service } from '@/core/S3Service.js';
import { HttpRequestService, discardResponseBody } from '@/core/HttpRequestService.js';
import { getSafeContentType, handleRangeRequest } from './FileServerUtils.js';
import type { FastifyReply, FastifyRequest } from 'fastify';

export class FileServerDriveDownloadHandler {
	constructor(
		private meta: MiMeta,
		private driveFilesRepository: DriveFilesRepository,
		private internalStorageService: InternalStorageService,
		private s3Service: S3Service,
		private httpRequestService: HttpRequestService,
	) {}

	private async fetchStoredObject(file: MiDriveFile) {
		if (file.userHost != null || file.url == null) return null;

		let response;
		try {
			response = await this.httpRequestService.send(file.url, {
				method: 'GET',
				timeout: 300_000,
				size: 0,
				isLocalAddressAllowed: true,
				redirect: 'manual',
			}, {
				throwErrorWhenResponseNotOk: false,
				validators: [],
			});
		} catch {
			return null;
		}

		if (response.status !== 200 || !(response.body instanceof Readable)) {
			discardResponseBody(response);
			return null;
		}

		const contentLengthHeader = response.headers.get('content-length');
		const contentLength = contentLengthHeader == null ? NaN : Number(contentLengthHeader);
		return {
			body: response.body,
			contentType: response.headers.get('content-type')?.split(';')[0]?.trim() ?? null,
			contentLength: Number.isFinite(contentLength) && contentLength >= 0 ? contentLength : file.size,
		};
	}

	private async sendStoredObject(file: MiDriveFile, reply: FastifyReply) {
		const storedObject = await this.fetchStoredObject(file);
		if (storedObject == null) return null;
		if (storedObject.contentType != null) reply.header('Content-Type', getSafeContentType(storedObject.contentType));
		reply.header('Content-Length', storedObject.contentLength);
		return reply.send(storedObject.body);
	}

	public async handle(request: FastifyRequest<{ Params: { '*': string } }>, reply: FastifyReply) {
		const key = request.params['*'];
		const file = key === '' ? null : await this.driveFilesRepository.findOneBy({ accessKey: key });
		if (file == null) {
			reply.code(404);
			return;
		}

		reply.header('Content-Type', getSafeContentType(file.type));
		reply.header('Cache-Control', 'private, max-age=31536000, immutable');
		reply.header('Content-Disposition', contentDisposition('attachment', file.name));

		if (file.storedInternal) {
			if (!/^[a-zA-Z0-9._-]+$/.test(key) || key === '.' || key === '..') {
				reply.code(404);
				return;
			}
			return handleRangeRequest(reply, request.headers.range as string | undefined, file.size, this.internalStorageService.resolvePath(key));
		}

		if (file.isLink) {
			reply.code(204);
			return;
		}

		if (!this.meta.useObjectStorage || this.meta.objectStorageBucket == null) {
			const storedReply = await this.sendStoredObject(file, reply);
			if (storedReply != null) return storedReply;
			reply.code(204);
			return;
		}

		let object;
		let objectError: unknown = null;
		try {
			object = await this.s3Service.getObject(this.meta, {
				Bucket: this.meta.objectStorageBucket,
				Key: key,
			});
		} catch (err) {
			objectError = err;
		}

		if (object?.Body instanceof Readable) {
			if (object.ContentType != null) reply.header('Content-Type', getSafeContentType(object.ContentType));
			reply.header('Content-Length', object.ContentLength ?? file.size);
			return reply.send(object.Body);
		}

		const storedReply = await this.sendStoredObject(file, reply);
		if (storedReply != null) return storedReply;

		if (objectError != null) {
			if (['NoSuchKey', 'NoSuchBucket', 'NotFound'].includes((objectError as { name?: string }).name ?? '')) {
				reply.code(404);
				return;
			}
			throw objectError;
		}

		reply.code(502);
		return;
	}
}
