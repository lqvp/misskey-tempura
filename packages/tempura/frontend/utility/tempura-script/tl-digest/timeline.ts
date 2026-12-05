/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import type { TlDigestTimelineParams, TlDigestWindow } from '@tempura/frontend/utility/tempura-script/tl-digest/types.js';

const API_PAGE_LIMIT = 100;
/** 1 回の確認・生成で遡るノート数の上限 (API 呼び出し回数を抑える) */
export const MAX_SCAN_NOTES = 500;

export interface ScanResult {
	notes: Misskey.entities.Note[];
	/** 期間の先頭まで (または TL の末尾まで) 走査し終えたか */
	complete: boolean;
}

export interface ScanTlDigestWindowOptions {
	win: TlDigestWindow;
	includeRenotes: boolean;
	signal: AbortSignal;
	isEnough: (notes: Misskey.entities.Note[]) => boolean;
	fetchTimeline: (params: TlDigestTimelineParams, signal: AbortSignal) => Promise<Misskey.entities.Note[]>;
	now: () => number;
}

/**
 * 指定期間の HTL ノートを新しい順から遡って取得する。
 * `isEnough` が真になるか、期間の先頭・TL の末尾・走査上限に達したら止める。
 */
export async function scanTlDigestWindow(options: ScanTlDigestWindowOptions): Promise<ScanResult> {
	const { win, includeRenotes, signal, isEnough, fetchTimeline, now } = options;
	const collected: Misskey.entities.Note[] = [];
	let untilId: string | undefined;
	let scanned = 0;

	while (scanned < MAX_SCAN_NOTES) {
		const limit = Math.min(API_PAGE_LIMIT, MAX_SCAN_NOTES - scanned);
		// untilDate は ID の時刻未満で絞り込むため、同一ミリ秒・同一秒 (objectid) のノートを
		// 取りこぼさないよう現在付近は指定せず、過去の上界は 1 秒進めてクライアント側で厳密に絞る
		const pageBoundary = untilId != null
			? { untilId }
			: (win.until < now() - 1000 ? { untilDate: win.until + 1000 } : {});
		const batch = await fetchTimeline({
			limit,
			...pageBoundary,
			withRenotes: includeRenotes,
		}, signal);

		if (!Array.isArray(batch) || batch.length === 0) {
			return { notes: collected, complete: true };
		}
		scanned += batch.length;

		for (const note of batch) {
			const createdMs = new Date(note.createdAt).getTime();
			if (createdMs > win.until) continue;
			if (createdMs < win.since) {
				return { notes: collected, complete: true };
			}
			collected.push(note);
		}

		if (isEnough(collected)) {
			return { notes: collected, complete: false };
		}

		const nextUntilId = batch[batch.length - 1]?.id;
		if (nextUntilId == null || nextUntilId === untilId) {
			return { notes: collected, complete: true };
		}
		untilId = nextUntilId;
	}

	return { notes: collected, complete: false };
}
