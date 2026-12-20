/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// TL系 endpoint が使う走査予算。pack後判定やアンテナ条件で落ちた候補を補うために
// 複数バッチ進める一方、1リクエストが無制限に履歴を読まないようにする。
export const TIMELINE_SCAN_BUDGET = 2000;

export type TimelineDateWindowParams = {
	sinceId?: string | null;
	untilId?: string | null;
	sinceDate?: number | null;
	untilDate?: number | null;
};

export type TimelineWindow = {
	sinceId?: string;
	untilId?: string;
};

export type InclusiveTimelineWindow = TimelineWindow & {
	ascending: boolean;
};

/**
 * 日時指定を、その時刻を含む最小IDベースのカーソルへ変換する。
 * sinceId/untilId が指定されている場合は、従来通り日時指定を走査境界に使わない。
 */
export function resolveInclusiveDateWindow(
	ps: TimelineDateWindowParams,
	idService: {
		genMinimum: (time: number) => string;
		isSecondPrecision: () => boolean;
	},
): InclusiveTimelineWindow {
	const useDateBounds = ps.sinceId == null && ps.untilId == null;
	const ascending = ps.sinceId != null
		? ps.untilId == null
		: ps.untilId == null && useDateBounds && ps.sinceDate != null && ps.untilDate == null;

	// 日時境界は同じミリ秒のIDを取りこぼさない最小IDで固定する。
	// until は指定ミリ秒を含めるため、次のミリ秒の最小IDを上限にする。
	const sinceDateBoundary = useDateBounds && ps.sinceDate != null ? idService.genMinimum(ps.sinceDate) : null;
	const untilDateBoundaryTime = useDateBounds && ps.untilDate != null
		? idService.isSecondPrecision()
			? Math.floor(ps.untilDate / 1000) * 1000 + 1000
			: ps.untilDate + 1
		: null;
	const untilDateBoundary = untilDateBoundaryTime != null ? idService.genMinimum(untilDateBoundaryTime) : null;

	return {
		sinceId: ps.sinceId ?? sinceDateBoundary ?? undefined,
		untilId: ps.untilId ?? untilDateBoundary ?? undefined,
		ascending,
	};
}

/**
 * fanout系TLで使われてきた、生成IDベースの日時カーソルを返す。
 * 生成IDは同じミリ秒の前後関係を保証しないため、精密な境界が必要な側には
 * resolveInclusiveDateWindow を使う。こちらは既存APIの互換性維持用。
 */
export function resolveGeneratedDateWindow(
	ps: TimelineDateWindowParams,
	idService: {
		gen: (time?: number) => string;
	},
): {
	sinceId: string | null;
	untilId: string | null;
} {
	if (ps.sinceId != null || ps.untilId != null) {
		return {
			untilId: ps.untilId ?? null,
			sinceId: ps.sinceId ?? null,
		};
	}

	return {
		untilId: ps.untilDate ? idService.gen(ps.untilDate) : null,
		sinceId: ps.sinceDate ? idService.gen(ps.sinceDate) : null,
	};
}

export type TimelineScanBatchWindow = TimelineWindow & {
	limit: number;
};

export type TimelineScanOptions<TInput, TOutput> = TimelineWindow & {
	ascending: boolean;
	targetCount: number;
	// false の場合は最終バッチの一致要素をすべて返し、バッチ境界でしか件数を見ない。
	// アンテナ補完のように、呼び出し側が後段で再度件数制限する走査向け。
	truncateAtTarget?: boolean;
	// true の場合、scanLimit を超えても一致要素が0件なら走査を続ける。
	// 空配列を履歴終端と解釈するページネーションでは、予算超過の空応答で打ち切れないため。
	// 何件か見つかった時点では通常通り scanLimit で止まり、scanned で超過量を計測できる。
	continueWhenEmptyAfterScanLimit?: boolean;
	batchSize: number;
	scanLimit: number;
	fetchBatch: (window: TimelineScanBatchWindow) => Promise<TInput[]>;
	getId: (input: TInput) => string;
	selectBatch: (batch: TInput[]) => TOutput[] | Promise<TOutput[]>;
};

export type TimelineScanResult<TOutput> = {
	items: TOutput[];
	scanned: number;
	cursor: string | null;
	exhausted: boolean;
	scanLimitReached: boolean;
};

/**
 * ID順の履歴をカーソルで複数バッチ走査し、条件を通った要素を targetCount 件まで集める。
 *
 * sinceId/untilId は常に排他境界として扱い、昇順なら最後に読んだIDを sinceId、
 * 降順なら untilId に進める。selectBatch が空でも候補バッチがいっぱいなら走査を続けるため、
 * pack後フィルタやアンテナ条件で1ページ分が空になっても履歴終端と誤判定しない。
 */
export async function scanIdOrderedWindow<TInput, TOutput>(
	options: TimelineScanOptions<TInput, TOutput>,
): Promise<TimelineScanResult<TOutput>> {
	const items: TOutput[] = [];
	let scanned = 0;
	let cursor: string | null = null;
	let exhausted = false;
	let sinceId = options.sinceId ?? undefined;
	let untilId = options.untilId ?? undefined;

	if (options.targetCount <= 0 || options.batchSize <= 0 || options.scanLimit <= 0) {
		return { items, scanned, cursor, exhausted, scanLimitReached: false };
	}

	const continueWhenEmptyAfterScanLimit = options.continueWhenEmptyAfterScanLimit === true;
	while (items.length < options.targetCount && (scanned < options.scanLimit || (continueWhenEmptyAfterScanLimit && items.length === 0))) {
		const remainingScanBudget = options.scanLimit - scanned;
		const limit = remainingScanBudget > 0 ? Math.min(options.batchSize, remainingScanBudget) : options.batchSize;
		const batch = await options.fetchBatch({ sinceId, untilId, limit });
		if (batch.length === 0) {
			exhausted = true;
			break;
		}

		scanned += batch.length;
		cursor = options.getId(batch[batch.length - 1]);

		const selected = await options.selectBatch(batch);
		for (const item of selected) {
			if (options.truncateAtTarget !== false && items.length >= options.targetCount) break;
			items.push(item);
		}

		if (batch.length < limit) {
			exhausted = true;
			break;
		}

		if (options.ascending) sinceId = cursor;
		else untilId = cursor;
	}

	return {
		items,
		scanned,
		cursor,
		exhausted,
		scanLimitReached: !exhausted && scanned >= options.scanLimit && items.length < options.targetCount,
	};
}
