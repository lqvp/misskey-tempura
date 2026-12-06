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

/**
 * packed note の emojiUrls に参照先メタデータを載せるためのキー。
 * `@` を2個含むため MFM の絵文字名としては解釈されず、通常の参照キーとも衝突しない。
 */
export function getRemoteEmojiReferenceTargetKey(referenceName: string, targetName: string, targetHost: string): string {
	return `${referenceName}@${targetName}@${targetHost}`;
}
