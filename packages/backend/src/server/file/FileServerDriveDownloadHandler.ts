/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Readable } from 'node:stream';
import type { MiMeta } from '@/models/Meta.js';
import type { DriveFilesRepository } from '@/models/_.js';
import { contentDisposition } from '@/misc/content-disposition.js';
import { InternalStorageService } from '@/core/InternalStorageService.js';
import { S3Service } from '@/core/S3Service.js';
import { getSafeContentType, handleRangeRequest } from './FileServerUtils.js';
import type { FastifyReply, FastifyRequest } from 'fastify';

export class FileServerDriveDownloadHandler {
	constructor(
		private meta: MiMeta,
		private driveFilesRepository: DriveFilesRepository,
		private internalStorageService: InternalStorageService,
		private s3Service: S3Service,
	) {}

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

		if (!this.meta.useObjectStorage || file.isLink || this.meta.objectStorageBucket == null) {
			reply.code(204);
			return;
		}

		let object;
		try {
			object = await this.s3Service.getObject(this.meta, {
				Bucket: this.meta.objectStorageBucket,
				Key: key,
			});
		} catch (err) {
			if (['NoSuchKey', 'NoSuchBucket', 'NotFound'].includes((err as { name?: string }).name ?? '')) {
				reply.code(404);
				return;
			}
			throw err;
		}

		if (!(object.Body instanceof Readable)) {
			reply.code(502);
			return;
		}
		if (object.ContentType != null) reply.header('Content-Type', getSafeContentType(object.ContentType));
		reply.header('Content-Length', object.ContentLength ?? file.size);
		return reply.send(object.Body);
	}
}
