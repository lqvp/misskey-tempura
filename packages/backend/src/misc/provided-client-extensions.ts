/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createHash } from 'node:crypto';
import type { ProvidedClientExtension } from '@/models/Meta.js';

export type ProvidedClientExtensionMetadata = Omit<ProvidedClientExtension, 'source'>;

/**
 * カタログ全体の置換を競合検出するためのリビジョンを返す。
 * 各拡張の内容 (更新時刻・ソース・公開状態を含む全フィールド) を配列順のまま
 * JSON 化して SHA-256 でハッシュ化する。
 */
export function providedClientExtensionsRevision(extensions: readonly ProvidedClientExtension[]): string {
	return createHash('sha256')
		.update(JSON.stringify(extensions.map(({ id, type, name, description, author, version, source, featured, published, updatedAt }) => ({
			id,
			type,
			name,
			description,
			author,
			version,
			source,
			featured,
			published,
			updatedAt,
		}))), 'utf8')
		.digest('hex');
}

/**
 * 監査ログに残す用のカタログ。ソース本文 (source) は含めず、メタ情報だけを返す。
 */
export function providedClientExtensionsForAuditLog(extensions: readonly ProvidedClientExtension[]): ProvidedClientExtensionMetadata[] {
	return extensions.map(({ id, type, name, description, author, version, featured, published, updatedAt }) => ({
		id,
		type,
		name,
		description,
		author,
		version,
		featured,
		published,
		updatedAt,
	}));
}
