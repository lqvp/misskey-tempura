/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { ScanResult } from '@tempura/frontend/utility/tempura-script/tl-digest/timeline.js';

const PREVIEW_CACHE_SIZE = 4;
/**
 * 件数確認 (refreshPendingCount) の走査結果を件数プレビュー向けに保持する有効期間。
 * バッジ表示の連続再取得を抑えるためだけに使い、外部 LLM への送信 (run) では再利用しない
 * (件数確認後に削除・非公開化・followers 化・isHidden 化されたノートを送らないため)。
 */
const PREVIEW_CACHE_TTL_MS = 5 * 60 * 1000;

/**
 * 件数確認 (refreshPendingCount) 専用キャッシュ (インスタンスごと・メモリのみ・永続化しない)。
 * 外部 LLM へ送信する run() では再利用せず、必ず最新タイムラインを取得し直す。
 */
export class TlDigestPreviewCache {
	private readonly cache = new Map<string, { scan: ScanResult; storedAt: number }>();

	constructor(private readonly now: () => number) {}

	put(key: string, value: ScanResult): void {
		this.cache.delete(key);
		this.cache.set(key, { scan: value, storedAt: this.now() });
		while (this.cache.size > PREVIEW_CACHE_SIZE) {
			const oldest = this.cache.keys().next().value;
			if (oldest == null) break;
			this.cache.delete(oldest);
		}
	}

	/** TTL を過ぎたエントリは破棄して undefined を返す */
	get(key: string): ScanResult | undefined {
		const entry = this.cache.get(key);
		if (entry == null) return undefined;
		if (this.now() - entry.storedAt > PREVIEW_CACHE_TTL_MS) {
			this.cache.delete(key);
			return undefined;
		}
		return entry.scan;
	}

	clear(): void {
		this.cache.clear();
	}
}
