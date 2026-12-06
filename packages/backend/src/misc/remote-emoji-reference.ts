/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * リモート絵文字キャッシュ行をノート本文から参照するためのショートコード。
 * 参照は常に送信側サーバー固有のため、既存の emoji.id をそのまま使う。
 */
export const REMOTE_EMOJI_REFERENCE_NAME_REGEXP = /^re_([A-Za-z0-9]{10,26})$/;

export function getRemoteEmojiReferenceName(emojiId: string): string {
	return `re_${emojiId}`;
}

export function parseRemoteEmojiReferenceId(name: string): string | null {
	return REMOTE_EMOJI_REFERENCE_NAME_REGEXP.exec(name)?.[1] ?? null;
}

export function isRemoteEmojiReferenceName(name: string): boolean {
	return REMOTE_EMOJI_REFERENCE_NAME_REGEXP.test(name);
}
