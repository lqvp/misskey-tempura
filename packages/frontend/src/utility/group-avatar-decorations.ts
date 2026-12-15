/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

type AvatarDecorationBase = { category?: string | null | undefined };
type AvatarDecorationRemoteBase = { host?: string | null | undefined; isRemote?: boolean | null | undefined };

/**
 * アバターデコレーションをカテゴリごとにグループ化します。
 * @param decorations アバターデコレーションの配列
 * @returns カテゴリごとにグループ化されたアバターデコレーションオブジェクト
 */
export function groupAvatarDecorations<T extends AvatarDecorationBase>(decorations: T[]) {
	const grouped: Record<string, T[]> = Object.create(null);

	for (const decoration of decorations) {
		const category = decoration.category ?? '';
		if (!(category in grouped)) {
			grouped[category] = [];
		}
		grouped[category].push(decoration);
	}

	return grouped;
}

export function getAvatarDecorationsRemoteStatus<T extends AvatarDecorationRemoteBase>(decorations: T[]) {
	const isRemoteOnly = decorations.every(decoration => decoration.isRemote === true);
	const remoteHosts = [...new Set(decorations.map(decoration => decoration.host).filter((host): host is string => host != null))];
	const remoteHost = isRemoteOnly && remoteHosts.length === 1 ? remoteHosts[0] ?? null : null;

	return { isRemoteOnly, remoteHost };
}
