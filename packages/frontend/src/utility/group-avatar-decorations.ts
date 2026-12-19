/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

type AvatarDecorationBase = { category?: string | null | undefined };

export function getAvatarDecorationCategory(category: string | null | undefined): string {
	return category != null && category.trim() !== '' ? category : '';
}

export function isUncategorizedAvatarDecoration(decoration: AvatarDecorationBase): boolean {
	return getAvatarDecorationCategory(decoration.category ?? null) === '';
}

type AvatarDecorationRemoteBase = { host?: string | null | undefined; isRemote?: boolean | null | undefined };

/**
 * アバターデコレーションをカテゴリごとにグループ化します。
 * @param decorations アバターデコレーションの配列
 * @returns カテゴリごとにグループ化されたアバターデコレーションオブジェクト
 */
export function groupAvatarDecorations<T extends AvatarDecorationBase>(decorations: T[]) {
	const grouped: Record<string, T[]> = Object.create(null);

	for (const decoration of decorations) {
		// null・空文字・空白だけのカテゴリは未分類フォルダへ集約する
		const category = getAvatarDecorationCategory(decoration.category ?? null);
		if (!(category in grouped)) {
			grouped[category] = [];
		}
		grouped[category].push(decoration);
	}

	return grouped;
}

export function getAvatarDecorationsRemoteStatus<T extends AvatarDecorationRemoteBase>(decorations: T[]) {
	let singleHost: string | null = null;
	let hasMultipleHosts = false;

	for (const decoration of decorations) {
		if (decoration.isRemote !== true) {
			return { isRemoteOnly: false, remoteHost: null };
		}
		if (!hasMultipleHosts && decoration.host != null) {
			if (singleHost == null) {
				singleHost = decoration.host;
			} else if (singleHost !== decoration.host) {
				hasMultipleHosts = true;
				singleHost = null;
			}
		}
	}

	return { isRemoteOnly: true, remoteHost: singleHost };
}

/**
 * 未分類 ('') を末尾にしたカテゴリ順でグループ化し、リモートのみのカテゴリ情報も付与します。
 */
export function getSortedAvatarDecorationGroups<T extends AvatarDecorationBase & AvatarDecorationRemoteBase>(decorations: T[]) {
	const grouped = groupAvatarDecorations(decorations);
	return Object.keys(grouped)
		.sort((a, b) => {
			if (a === '') return 1;
			if (b === '') return -1;
			return a.localeCompare(b);
		})
		.map(category => {
			const items = grouped[category];
			const { isRemoteOnly, remoteHost } = getAvatarDecorationsRemoteStatus(items);
			return [category, items, isRemoteOnly, remoteHost] as const;
		});
}
