/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import { FILE_TYPE_BROWSERSAFE } from '@/const.js';
import { contentDisposition } from '@/misc/content-disposition.js';
import { StatusError } from '@/misc/status-error.js';
import type { IImageStreamable } from '@/core/ImageProcessingService.js';
import type { FastifyReply } from 'fastify';

export type RangeStream = {
	stream: fs.ReadStream;
	start: number;
	end: number;
	chunksize: number;
};

/**
 * Range リクエストに対応したストリームを作成する
 */
export function createRangeStream(rangeHeader: string, size: number, path: string): RangeStream {
	if (!Number.isFinite(size) || size <= 0) {
		throw new StatusError('Range Not Satisfiable', 416);
	}

	const match = /^bytes=(.+)$/i.exec(rangeHeader.trim());
	if (match == null) {
		throw new StatusError('Range Not Satisfiable', 416);
	}

	for (const spec of match[1].split(',').map(part => part.trim()).filter(part => part !== '')) {
		const parts = spec.split('-');
		if (parts.length !== 2) {
			throw new StatusError('Range Not Satisfiable', 416);
		}
		const [startText, endText] = parts;

		if (startText === '') {
			if (!/^\d+$/.test(endText)) {
				throw new StatusError('Range Not Satisfiable', 416);
			}
			const suffixLength = Number.parseInt(endText, 10);
			if (!Number.isSafeInteger(suffixLength)) {
				throw new StatusError('Range Not Satisfiable', 416);
			}
			if (suffixLength === 0) continue;
			const start = Math.max(size - suffixLength, 0);
			const end = size - 1;
			return {
				stream: fs.createReadStream(path, { start, end }),
				start,
				end,
				chunksize: end - start + 1,
			};
		}

		if (!/^\d+$/.test(startText)) {
			throw new StatusError('Range Not Satisfiable', 416);
		}
		const start = Number.parseInt(startText, 10);
		if (!Number.isSafeInteger(start)) {
			throw new StatusError('Range Not Satisfiable', 416);
		}
		if (start >= size) {
			// 複数範囲のうち満たせないものは次の指定へ進む
			continue;
		}

		let end: number;
		if (endText === '') {
			end = size - 1;
		} else {
			if (!/^\d+$/.test(endText)) {
				throw new StatusError('Range Not Satisfiable', 416);
			}
			const endBigInt = BigInt(endText);
			if (endBigInt < BigInt(start)) {
				throw new StatusError('Range Not Satisfiable', 416);
			}
			end = endBigInt >= BigInt(size) ? size - 1 : Number(endBigInt);
		}

		return {
			stream: fs.createReadStream(path, { start, end }),
			start,
			end,
			chunksize: end - start + 1,
		};
	}

	throw new StatusError('Range Not Satisfiable', 416);
}

/**
 * ストリームにcleanupハンドラを設定する
 * ストリームでない場合は即座にcleanupを実行する
 */
export function attachStreamCleanup(data: IImageStreamable['data'], cleanup: () => void): void {
	if ('pipe' in data && typeof data.pipe === 'function') {
		data.on('end', cleanup);
		data.on('close', cleanup);
	} else {
		cleanup();
	}
}

/**
 * MIME タイプがブラウザセーフかどうかに応じて Content-Type を返す
 */
export function getSafeContentType(mime: string): string {
	return FILE_TYPE_BROWSERSAFE.includes(mime) ? mime : 'application/octet-stream';
}

/**
 * Range リクエストを処理してストリームを返す
 * Range ヘッダーがない場合は通常のストリームを返す
 * Accept-Ranges / Content-Length ヘッダーもここで設定する
 */
export function handleRangeRequest(
	reply: FastifyReply,
	rangeHeader: string | undefined,
	size: number,
	path: string,
): fs.ReadStream {
	reply.header('Accept-Ranges', 'bytes');
	if (rangeHeader) {
		const { stream, start, end, chunksize } = createRangeStream(rangeHeader, size, path);
		reply.header('Content-Range', `bytes ${start}-${end}/${size}`);
		reply.header('Content-Length', chunksize);
		reply.code(206);
		return stream;
	}
	reply.header('Content-Length', size);
	return fs.createReadStream(path);
}

export type FileResponseOptions = {
	mime: string;
	filename: string;
	cacheControl?: string;
};

/**
 * ファイルレスポンス用の共通ヘッダーを設定する
 */
export function setFileResponseHeaders(
	reply: FastifyReply,
	options: FileResponseOptions,
): void {
	reply.header('Content-Type', getSafeContentType(options.mime));
	reply.header('Cache-Control', options.cacheControl ?? 'max-age=31536000, immutable');
	reply.header('Content-Disposition', contentDisposition('inline', options.filename));
}

/**
 * cleanup が必要なファイルかどうかを判定する型ガード
 */
export function needsCleanup<T extends { kind?: string; cleanup?: () => void }>(file: T): file is T & { cleanup: () => void } {
	return 'cleanup' in file && typeof file.cleanup === 'function';
}
