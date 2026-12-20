/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * ノートが指定された時間条件に基づいて非表示対象かどうかを判定する
 * @param hiddenBefore 非表示条件（負の値: 作成からの経過秒数、正の値: UNIXタイムスタンプ秒、null: 判定しない）
 * @param createdAt ノートの作成日時（ISO 8601形式の文字列 または Date オブジェクト）
 * @returns 非表示にすべき場合は true
 */
export function shouldHideNoteByTime(hiddenBefore: number | null | undefined, createdAt: string | Date): boolean {
	if (hiddenBefore == null) {
		return false;
	}

	const createdAtTime = typeof createdAt === 'string' ? new Date(createdAt).getTime() : createdAt.getTime();
	const threshold = hiddenBeforeThreshold(hiddenBefore);
	return threshold != null && createdAtTime <= threshold;
}

/**
 * この時刻(ミリ秒)以前に作成されたノートが非表示・降格対象になる境界を返す。
 * 作成時刻が境界より後のノートだけが公開対象に残る。条件がなければ null。
 */
export function hiddenBeforeThreshold(hiddenBefore: number | null | undefined, now = Date.now()): number | null {
	if (hiddenBefore == null) return null;
	return hiddenBefore <= 0 ? now + hiddenBefore * 1000 : hiddenBefore * 1000;
}
