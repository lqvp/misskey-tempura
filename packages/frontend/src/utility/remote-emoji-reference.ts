/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { misskeyApiGet } from '@/utility/misskey-api.js';

export type RemoteEmojiReferenceTarget = {
	name: string;
	host: string;
};

const referenceTargetCache = new Map<string, Promise<RemoteEmojiReferenceTarget | null>>();

/**
 * ノート外の描画 (chat 等) で参照先メタデータが渡されない場合に、参照先を一度だけ取得する。
 */
export function resolveRemoteEmojiReferenceTarget(referenceName: string): Promise<RemoteEmojiReferenceTarget | null> {
	const cached = referenceTargetCache.get(referenceName);
	if (cached != null) return cached;

	const resolving = misskeyApiGet('emoji', { name: referenceName }).then(emoji => {
		if (emoji.host == null) {
			referenceTargetCache.delete(referenceName);
			return null;
		}
		return {
			name: emoji.name,
			host: emoji.host,
		};
	}).catch(() => {
		referenceTargetCache.delete(referenceName);
		return null;
	});

	referenceTargetCache.set(referenceName, resolving);
	return resolving;
}
