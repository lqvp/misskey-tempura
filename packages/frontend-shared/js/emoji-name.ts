/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const colonsRegex = /:/g;
const localHostMarkRegex = /@\./;

/**
 * リアクション文字列から絵文字名を取り出す
 * (例: `:name@.:` → `name`、`:name@host:` → `name@host`、Unicode絵文字はそのまま)
 */
export function getEmojiNameFromReaction(reaction: string): string {
	return reaction.replace(colonsRegex, '').replace(localHostMarkRegex, '');
}

/**
 * カスタム絵文字のname (`:name:` 形式または素の `name`) から、前後のコロンとローカルホストマーク (`@.`) を除いた名前を取り出す
 * (例: `:name@.:` → `name`、`name@host` → `name@host`)
 */
export function normalizeCustomEmojiName(name: string): string {
	return (name[0] === ':' ? name.substring(1, name.length - 1) : name).replace('@.', '');
}

/**
 * ローカル (自ホスト) のカスタム絵文字かどうかを判定する
 * (`name` には `normalizeCustomEmojiName` で正規化した名前を渡すこと。
 * リアクション文字列に対しては `isLocalCustomEmojiReaction` を使うこと)
 */
export function isLocalCustomEmojiName(name: string, host: string | null | undefined): boolean {
	return !host && (name.endsWith('@.') || !name.includes('@'));
}

/**
 * リアクション文字列がローカル (自ホスト) のカスタム絵文字かどうかを判定する
 * (`:name@.:` のようにローカルホストマークを保持している場合のみtrue。Unicode絵文字はfalse)
 */
export function isLocalCustomEmojiReaction(reaction: string): boolean {
	return reaction[0] === ':' && reaction.includes('@.');
}

/**
 * カスタム絵文字の画像パスを組み立てる
 * (例: (`name`, `host`) → `/emoji/name@host.webp`、(`name`, null) → `/emoji/name.webp`)
 */
export function getCustomEmojiImagePath(name: string, host: string | null | undefined): string {
	return host ? `/emoji/${name}@${host}.webp` : `/emoji/${name}.webp`;
}

// `パストラバーサルを受け付けないようにする
const customEmojiImagePathRegex = /^\/emoji\/[\w+\-.@]+\.webp$/;

/**
 * `getCustomEmojiImagePath` が生成する形式の (自サーバーの `/emoji/` エンドポイントを指す) パスかどうかを判定する
 */
export function isCustomEmojiImagePath(url: string): boolean {
	return customEmojiImagePathRegex.test(url);
}

/**
 * tempura: ノート本文用のリモート絵文字参照 (`re_<emoji.id>`) かどうかを判定する
 */
const remoteEmojiReferenceNameRegex = /^re_[A-Za-z0-9]{10,26}$/;
export function isRemoteEmojiReferenceName(name: string): boolean {
	return remoteEmojiReferenceNameRegex.test(name);
}

/**
 * tempura: packed note の emojiUrls に載る参照先メタデータキー (`re_<id>@<name>@<host>`) から参照先を取り出す
 */
export function getRemoteEmojiReferenceTarget(emojiUrls: Record<string, string>, referenceName: string): { name: string; host: string } | null {
	if (!isRemoteEmojiReferenceName(referenceName)) return null;

	const prefix = `${referenceName}@`;
	for (const key of Object.keys(emojiUrls)) {
		if (!key.startsWith(prefix)) continue;
		const target = key.slice(prefix.length);
		const separatorIndex = target.indexOf('@');
		if (separatorIndex <= 0 || separatorIndex === target.length - 1) continue;
		return {
			name: target.slice(0, separatorIndex),
			host: target.slice(separatorIndex + 1),
		};
	}

	return null;
}

/**
 * リアクション文字列を比較用に正規化する
 * `:x:` と `:x@.:` はどちらもローカル絵文字なので揃える。Unicode 絵文字は異体字セレクタの有無を無視する
 */
export function normalizeReactionForCompare(reaction: string): string {
	return reaction.replace(/^:([^:@]+)@\.:$/, ':$1:').replace(/\ufe0f/g, '');
}
