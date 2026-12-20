/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, it } from 'vitest';
import {
	resolveGeneratedDateWindow,
	resolveInclusiveDateWindow,
	scanIdOrderedWindow,
} from '@/misc/timeline-cursor.js';
import type { TimelineScanBatchWindow } from '@/misc/timeline-cursor.js';

type Row = {
	id: string;
	keep: boolean;
};

function fetchRows(rows: Row[]) {
	return async (window: TimelineScanBatchWindow): Promise<Row[]> => {
		let result = rows;
		if (window.sinceId != null) result = result.filter(row => row.id > window.sinceId!);
		if (window.untilId != null) result = result.filter(row => row.id < window.untilId!);
		return result.slice(0, window.limit);
	};
}

describe('scanIdOrderedWindow', () => {
	it('selectBatchが空でも候補バッチがいっぱいなら降順走査を続ける', async () => {
		const rows: Row[] = [
			{ id: '30', keep: false },
			{ id: '20', keep: false },
			{ id: '10', keep: true },
		];
		const windows: TimelineScanBatchWindow[] = [];

		const scan = await scanIdOrderedWindow<Row, string>({
			ascending: false,
			targetCount: 1,
			batchSize: 2,
			scanLimit: 10,
			fetchBatch: async window => {
				windows.push(window);
				return fetchRows(rows)(window);
			},
			getId: row => row.id,
			selectBatch: batch => batch.filter(row => row.keep).map(row => row.id),
		});

		expect(scan.items).toEqual(['10']);
		expect(scan.scanned).toBe(3);
		expect(scan.exhausted).toBe(true);
		expect(scan.scanLimitReached).toBe(false);
		expect(windows).toHaveLength(2);
		expect(windows[1].untilId).toBe('20');
	});

	it('昇順走査ではsinceIdだけを進め、untilIdを固定する', async () => {
		const rows: Row[] = [
			{ id: '10', keep: true },
			{ id: '20', keep: true },
			{ id: '30', keep: true },
		];
		const windows: TimelineScanBatchWindow[] = [];

		const scan = await scanIdOrderedWindow<Row, string>({
			ascending: true,
			sinceId: '05',
			untilId: '35',
			targetCount: 3,
			batchSize: 2,
			scanLimit: 10,
			fetchBatch: async window => {
				windows.push(window);
				return fetchRows(rows)(window);
			},
			getId: row => row.id,
			selectBatch: batch => batch.filter(row => row.keep).map(row => row.id),
		});

		expect(scan.items).toEqual(['10', '20', '30']);
		expect(windows).toHaveLength(2);
		expect(windows[0]).toEqual({ sinceId: '05', untilId: '35', limit: 2 });
		expect(windows[1]).toEqual({ sinceId: '20', untilId: '35', limit: 2 });
	});

	it('scanLimitに達すると走査を打ち切り、位置と件数を返す', async () => {
		const rows: Row[] = Array.from({ length: 10 }, (_, i) => ({
			id: String(20 - i).padStart(2, '0'),
			keep: false,
		}));
		const windows: TimelineScanBatchWindow[] = [];

		const scan = await scanIdOrderedWindow<Row, string>({
			ascending: false,
			targetCount: 1,
			batchSize: 2,
			scanLimit: 3,
			fetchBatch: async window => {
				windows.push(window);
				return fetchRows(rows)(window);
			},
			getId: row => row.id,
			selectBatch: batch => batch.filter(row => row.keep).map(row => row.id),
		});

		expect(scan.items).toEqual([]);
		expect(scan.scanned).toBe(3);
		expect(scan.cursor).toBe('18');
		expect(scan.exhausted).toBe(false);
		expect(scan.scanLimitReached).toBe(true);
		expect(windows.map(window => window.limit)).toEqual([2, 1]);
	});

	it('scanLimitを超えても0件なら空ページによる履歴終端を避けて走査を続ける', async () => {
		const rows: Row[] = Array.from({ length: 6 }, (_, i) => ({
			id: String(20 - i).padStart(2, '0'),
			keep: i === 5,
		}));
		const windows: TimelineScanBatchWindow[] = [];

		const scan = await scanIdOrderedWindow<Row, string>({
			ascending: false,
			targetCount: 1,
			continueWhenEmptyAfterScanLimit: true,
			batchSize: 2,
			scanLimit: 4,
			fetchBatch: async window => {
				windows.push(window);
				return fetchRows(rows)(window);
			},
			getId: row => row.id,
			selectBatch: batch => batch.filter(row => row.keep).map(row => row.id),
		});

		expect(scan.items).toEqual(['15']);
		expect(scan.scanned).toBe(6);
		expect(scan.scanLimitReached).toBe(false);
		expect(windows.map(window => window.limit)).toEqual([2, 2, 2]);
	});

	it('短いバッチを履歴終端として扱い、余分な取得をしない', async () => {
		const rows: Row[] = [
			{ id: '20', keep: false },
			{ id: '10', keep: false },
		];
		let fetchCount = 0;

		const scan = await scanIdOrderedWindow<Row, string>({
			ascending: false,
			targetCount: 1,
			batchSize: 3,
			scanLimit: 10,
			fetchBatch: async window => {
				fetchCount++;
				return fetchRows(rows)(window);
			},
			getId: row => row.id,
			selectBatch: batch => batch.filter(row => row.keep).map(row => row.id),
		});

		expect(scan.exhausted).toBe(true);
		expect(scan.scanLimitReached).toBe(false);
		expect(fetchCount).toBe(1);
	});

	it('targetCountが0以下なら取得しない', async () => {
		let fetchCount = 0;
		const scan = await scanIdOrderedWindow<Row, string>({
			ascending: false,
			targetCount: 0,
			batchSize: 2,
			scanLimit: 10,
			fetchBatch: async () => {
				fetchCount++;
				return [];
			},
			getId: (row: Row) => row.id,
			selectBatch: () => [],
		});

		expect(scan.items).toEqual([]);
		expect(fetchCount).toBe(0);
	});
});

describe('resolveInclusiveDateWindow', () => {
	const idService = {
		genMinimum: (time: number) => `min-${time}`,
		isSecondPrecision: () => false,
	};

	it('sinceDate=0を現在時刻ではなくepochの下限として扱う', () => {
		expect(resolveInclusiveDateWindow({ sinceDate: 0 }, idService)).toEqual({
			sinceId: 'min-0',
			untilId: undefined,
			ascending: true,
		});
	});

	it('untilDateは指定ミリ秒を含むよう次のミリ秒の最小IDにする', () => {
		expect(resolveInclusiveDateWindow({ sinceDate: 1000, untilDate: 1500 }, idService)).toEqual({
			sinceId: 'min-1000',
			untilId: 'min-1501',
			ascending: false,
		});
	});

	it('秒精度IDではuntilDateを次の秒の最小IDにする', () => {
		expect(resolveInclusiveDateWindow({ untilDate: 1500 }, {
			...idService,
			isSecondPrecision: () => true,
		})).toEqual({
			sinceId: undefined,
			untilId: 'min-2000',
			ascending: false,
		});
	});

	it('ID指定がある側では日時境界を使わない', () => {
		expect(resolveInclusiveDateWindow({ sinceId: 'id-since', sinceDate: 1000, untilDate: 1500 }, idService)).toEqual({
			sinceId: 'id-since',
			untilId: undefined,
			ascending: true,
		});
	});
});

describe('resolveGeneratedDateWindow', () => {
	it('日時を生成IDへ変換し、明示IDを優先する', () => {
		const idService = { gen: (time?: number) => `gen-${time}` };
		expect(resolveGeneratedDateWindow({ sinceDate: 1000, untilDate: 2000 }, idService)).toEqual({
			sinceId: 'gen-1000',
			untilId: 'gen-2000',
		});
		expect(resolveGeneratedDateWindow({ sinceId: 'id-since', untilDate: 2000 }, idService)).toEqual({
			sinceId: 'id-since',
			untilId: null,
		});
		expect(resolveGeneratedDateWindow({ untilId: 'id-until', sinceDate: 1000 }, idService)).toEqual({
			sinceId: null,
			untilId: 'id-until',
		});
	});
});
