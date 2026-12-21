/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { pipeline, Readable, Transform } from 'node:stream';
import type { MiMeta } from '@/models/Meta.js';
import type { AnnualRecapsRepository, DriveFilesRepository } from '@/models/_.js';
import type { MiDriveFile } from '@/models/DriveFile.js';
import { contentDisposition } from '@/misc/content-disposition.js';
import { InternalStorageService } from '@/core/InternalStorageService.js';
import { S3Service } from '@/core/S3Service.js';
import { HttpRequestService, discardResponseBody } from '@/core/HttpRequestService.js';
import { getSafeContentType, handleRangeRequest } from './FileServerUtils.js';
import type { FastifyReply, FastifyRequest } from 'fastify';

const MAX_RECAP_IMAGE_SIZE = 16 * 1024 * 1024;

function limitStream(stream: Readable, maxBytes: number): Readable {
	let bytes = 0;
	const limiter = new Transform({
		transform(chunk: Buffer, _encoding, callback) {
			bytes += chunk.length;
			if (bytes > maxBytes) {
				callback(new Error('Stored object exceeds the recorded file size'));
				return;
			}
			callback(null, chunk);
		},
	});
	return pipeline(stream, limiter, () => {});
}

export class FileServerDriveDownloadHandler {
	constructor(
		private meta: MiMeta,
		private driveFilesRepository: DriveFilesRepository,
		private annualRecapsRepository: AnnualRecapsRepository,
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
				timeout: 60_000,
				size: file.size,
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

		const contentType = response.headers.get('content-type')?.split(';')[0]?.trim() ?? null;
		if (contentType != null && contentType !== file.type) {
			discardResponseBody(response);
			return null;
		}

		return {
			body: limitStream(response.body, file.size),
			contentLength: file.size,
		};
	}

	private async sendStoredObject(file: MiDriveFile, reply: FastifyReply) {
		const storedObject = await this.fetchStoredObject(file);
		if (storedObject == null) return null;
		reply.header('Content-Length', storedObject.contentLength);
		return reply.send(storedObject.body);
	}

	public async handle(request: FastifyRequest<{ Params: { '*': string } }>, reply: FastifyReply) {
		const key = request.params['*'];
		// accessKey is the random capability used by file URLs; the recap reference scopes this route to generated images.
		const file = key === '' ? null : await this.driveFilesRepository.findOneBy({ accessKey: key });
		const recap = file == null ? null : await this.annualRecapsRepository.findOneBy({ imageFileId: file.id });
		if (recap == null || file == null || file.accessKey == null || file.type !== 'image/png') {
			reply.code(404);
			return;
		}
		if (file.size <= 0 || file.size > MAX_RECAP_IMAGE_SIZE) {
			reply.code(413);
			return;
		}

		reply.header('Content-Type', getSafeContentType(file.type));
		reply.header('Cache-Control', 'private, max-age=31536000, immutable');
		reply.header('Content-Disposition', contentDisposition('attachment', file.name));

		if (file.storedInternal) {
			if (!/^[a-zA-Z0-9._-]+$/.test(file.accessKey) || file.accessKey === '.' || file.accessKey === '..') {
				reply.code(404);
				return;
			}
			return handleRangeRequest(reply, request.headers.range as string | undefined, file.size, this.internalStorageService.resolvePath(file.accessKey));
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
				Key: file.accessKey,
				Range: `bytes=0-${file.size - 1}`,
			});
		} catch (err) {
			objectError = err;
		}

		if (object?.Body instanceof Readable) {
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
