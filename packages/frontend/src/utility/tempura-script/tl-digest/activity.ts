/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ref } from 'vue';
import { miLocalStorage } from '@/local-storage.js';

export interface TlDigestAutoGenerateSentWindow {
	since: number;
	until: number;
}

export interface TlDigestStoredState {
	lastSeenAt: number;
	pendingSince: number | null;
	pendingUntil: number | null;
	/** 自動生成で送信済みにした不在期間 (reload 後の再送を防ぐ) */
	autoGenerateSentWindows?: TlDigestAutoGenerateSentWindow[];
}

/** 記録対象とする最小の離席時間 (30分: ウィジェットの最小閾値と一致) */
export const MIN_TRACKED_ABSENCE_MS = 30 * 60 * 1000;

/** 未読期間の最大遡及時間 (24時間) */
export const MAX_ABSENCE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** 前回の pending を未消化のまま再度すぐ閉じたとみなす猶予時間 (5分) */
const MERGE_PENDING_GRACE_MS = 5 * 60 * 1000;

/** アクティブ時の最終閲覧時刻更新間隔 (1分) */
const HEARTBEAT_INTERVAL_MS = 60 * 1000;

/** 自動生成の送信済み期間の保持件数 */
const MAX_AUTOGENERATE_SENT_WINDOWS = 16;

export const pendingSinceRef = ref<number | null>(null);
export const pendingUntilRef = ref<number | null>(null);

let activeUserId: string | null = null;
let heartbeatTimer: number | null = null;
let initialized = false;

function storageKey(userId: string): `tlDigestState:${string}` {
	return `tlDigestState:${userId}`;
}

export function loadTlDigestStoredState(userId: string): TlDigestStoredState | null {
	try {
		const raw = miLocalStorage.getItem(storageKey(userId));
		if (raw == null) return null;
		const parsed = JSON.parse(raw) as Partial<TlDigestStoredState>;
		if (typeof parsed.lastSeenAt !== 'number' || !Number.isFinite(parsed.lastSeenAt)) {
			return null;
		}
		return {
			lastSeenAt: parsed.lastSeenAt,
			pendingSince: typeof parsed.pendingSince === 'number' && Number.isFinite(parsed.pendingSince) ? parsed.pendingSince : null,
			pendingUntil: typeof parsed.pendingUntil === 'number' && Number.isFinite(parsed.pendingUntil) ? parsed.pendingUntil : null,
			autoGenerateSentWindows: normalizeAutoGenerateSentWindows(parsed.autoGenerateSentWindows),
		};
	} catch {
		return null;
	}
}

function normalizeAutoGenerateSentWindows(value: unknown): TlDigestAutoGenerateSentWindow[] {
	if (!Array.isArray(value)) return [];
	const seen = new Set<string>();
	const windows: TlDigestAutoGenerateSentWindow[] = [];
	for (const item of value) {
		if (item == null || typeof item !== 'object') continue;
		const { since, until } = item as Partial<TlDigestAutoGenerateSentWindow>;
		if (typeof since !== 'number' || !Number.isFinite(since)) continue;
		if (typeof until !== 'number' || !Number.isFinite(until) || until <= since) continue;
		const key = `${since}:${until}`;
		if (seen.has(key)) continue;
		seen.add(key);
		windows.push({ since, until });
	}
	return windows.slice(-MAX_AUTOGENERATE_SENT_WINDOWS);
}

function saveTlDigestStoredState(userId: string, state: TlDigestStoredState): void {
	// 既存の送信済み期間を、引き継ぎを意識していない通常の状態更新が消さないようにする
	const existing = loadTlDigestStoredState(userId);
	const next: TlDigestStoredState = {
		...state,
		autoGenerateSentWindows: state.autoGenerateSentWindows ?? existing?.autoGenerateSentWindows ?? [],
	};
	try {
		miLocalStorage.setItem(storageKey(userId), JSON.stringify(next));
	} catch {
		// localStorage 書き込み失敗時は無視
	}
	pendingSinceRef.value = next.pendingSince;
	pendingUntilRef.value = next.pendingUntil;
}

/**
 * 復帰・起動・定期チェック時に離席ギャップを評価し、`lastSeenAt` を更新する
 */
export function evaluateTlDigestActivity(userId: string, now = Date.now()): TlDigestStoredState {
	const existing = loadTlDigestStoredState(userId);
	if (existing == null) {
		const initial: TlDigestStoredState = {
			lastSeenAt: now,
			pendingSince: null,
			pendingUntil: null,
		};
		saveTlDigestStoredState(userId, initial);
		return initial;
	}

	const gap = now - existing.lastSeenAt;
	let pendingSince = existing.pendingSince;
	let pendingUntil = existing.pendingUntil;

	if (gap >= MIN_TRACKED_ABSENCE_MS) {
		const earliestAllowed = now - MAX_ABSENCE_WINDOW_MS;
		// 前回の pending が未消化のまま短時間で再び離席した場合は開始時刻を引き継ぐ
		const canMergePrevious =
			pendingSince != null &&
			pendingUntil != null &&
			existing.lastSeenAt - pendingUntil <= MERGE_PENDING_GRACE_MS;

		const candidateSince = canMergePrevious && pendingSince != null
			? Math.min(pendingSince, existing.lastSeenAt)
			: existing.lastSeenAt;

		pendingSince = Math.max(earliestAllowed, candidateSince);
		pendingUntil = now;
	}

	const next: TlDigestStoredState = {
		lastSeenAt: now,
		pendingSince,
		pendingUntil,
	};
	saveTlDigestStoredState(userId, next);
	return next;
}

/**
 * タブ非表示に移行した時点の `lastSeenAt` を記録する
 */
export function touchTlDigestLastSeen(userId: string, now = Date.now()): void {
	const existing = loadTlDigestStoredState(userId);
	// 別タブで pending が消化されて null になった状態を復活させないよう、existing の有無で判定する
	const next: TlDigestStoredState = {
		lastSeenAt: now,
		pendingSince: existing != null ? existing.pendingSince : pendingSinceRef.value,
		pendingUntil: existing != null ? existing.pendingUntil : pendingUntilRef.value,
	};
	saveTlDigestStoredState(userId, next);
}

/**
 * 未読期間のお知らせを消化済み（まとめる実行 or 閉じる）にする。
 * `expectedWindow` が指定された場合は、保存済みの pending がその期間と一致するときだけ消化する
 * (生成待ち・再生成中に新しく記録された別期間の pending を誤って消さないため)。
 */
export function dismissTlDigestPending(
	userId: string | null = activeUserId,
	expectedWindow?: { since: number; until: number } | null,
	now = Date.now(),
): void {
	if (userId == null) {
		if (
			expectedWindow != null &&
			(pendingSinceRef.value !== expectedWindow.since || pendingUntilRef.value !== expectedWindow.until)
		) {
			return;
		}
		pendingSinceRef.value = null;
		pendingUntilRef.value = null;
		return;
	}
	const existing = loadTlDigestStoredState(userId);
	if (expectedWindow != null) {
		const storedSince = existing != null ? existing.pendingSince : pendingSinceRef.value;
		const storedUntil = existing != null ? existing.pendingUntil : pendingUntilRef.value;
		if (storedSince !== expectedWindow.since || storedUntil !== expectedWindow.until) {
			if (existing != null) {
				pendingSinceRef.value = existing.pendingSince;
				pendingUntilRef.value = existing.pendingUntil;
			}
			return;
		}
	}
	pendingSinceRef.value = null;
	pendingUntilRef.value = null;
	saveTlDigestStoredState(userId, {
		lastSeenAt: existing?.lastSeenAt ?? now,
		pendingSince: null,
		pendingUntil: null,
	});
}

export function hasTlDigestAutoGenerateSent(userId: string, win: TlDigestAutoGenerateSentWindow): boolean {
	const existing = loadTlDigestStoredState(userId);
	return existing?.autoGenerateSentWindows?.some((sent) => sent.since === win.since && sent.until === win.until) === true;
}

/**
 * 自動生成で送信を開始した不在期間を記録する。
 * reload でメモリ内の確保状態が消えても、同じ期間を再送しないようにするため。
 */
export function markTlDigestAutoGenerateSent(userId: string, win: TlDigestAutoGenerateSentWindow, now = Date.now()): void {
	const existing = loadTlDigestStoredState(userId);
	const cutoff = now - MAX_ABSENCE_WINDOW_MS;
	const windows = (existing?.autoGenerateSentWindows ?? []).filter((sent) => sent.until >= cutoff);
	if (!windows.some((sent) => sent.since === win.since && sent.until === win.until)) {
		windows.push({ since: win.since, until: win.until });
	}
	saveTlDigestStoredState(userId, {
		lastSeenAt: existing?.lastSeenAt ?? now,
		pendingSince: existing?.pendingSince ?? null,
		pendingUntil: existing?.pendingUntil ?? null,
		autoGenerateSentWindows: windows.slice(-MAX_AUTOGENERATE_SENT_WINDOWS),
	});
}

/**
 * 指定された不在閾値（分）を満たす pending ウィンドウがあれば返す
 */
export function getActivePendingWindow(thresholdMinutes: number): { since: number; until: number } | null {
	const since = pendingSinceRef.value;
	const until = pendingUntilRef.value;
	if (since == null || until == null || until <= since) return null;
	const thresholdMs = Math.max(1, thresholdMinutes) * 60 * 1000;
	if (until - since < thresholdMs) return null;
	return { since, until };
}

export function stopTlDigestActivity(): void {
	activeUserId = null;
	pendingSinceRef.value = null;
	pendingUntilRef.value = null;
	if (heartbeatTimer != null) {
		window.clearInterval(heartbeatTimer);
		heartbeatTimer = null;
	}
}

/**
 * グローバルな離席トラッキングを開始する (`mainBoot()` から 1 回呼ぶ)
 */
export function initTlDigestActivity(userId: string): void {
	activeUserId = userId;
	// バックグラウンドタブでの起動時は保存状態の読込のみ行い、実際に visible になるまで
	// lastSeenAt / pendingUntil を進めない (不在期間の途中分が抜け落ちるのを防ぐ)
	if (typeof window !== 'undefined' && window.document.visibilityState !== 'visible') {
		const existing = loadTlDigestStoredState(userId);
		pendingSinceRef.value = existing?.pendingSince ?? null;
		pendingUntilRef.value = existing?.pendingUntil ?? null;
	} else {
		evaluateTlDigestActivity(userId);
	}

	if (initialized || typeof window === 'undefined') return;
	initialized = true;

	window.document.addEventListener('visibilitychange', () => {
		if (activeUserId == null) return;
		if (window.document.visibilityState === 'visible') {
			evaluateTlDigestActivity(activeUserId);
		} else {
			touchTlDigestLastSeen(activeUserId);
		}
	});

	window.addEventListener('pagehide', () => {
		if (activeUserId == null) return;
		// 非表示のまま閉じた場合は、非表示になった時点の lastSeenAt を保持する
		// (ここで上書きすると、見ていなかった時間が閲覧済み扱いになる)
		if (window.document.visibilityState !== 'visible') return;
		touchTlDigestLastSeen(activeUserId);
	});

	window.addEventListener('storage', (ev) => {
		if (activeUserId == null) return;
		if (ev.key !== null && ev.key !== storageKey(activeUserId)) return;
		const synced = loadTlDigestStoredState(activeUserId);
		pendingSinceRef.value = synced?.pendingSince ?? null;
		pendingUntilRef.value = synced?.pendingUntil ?? null;
	});

	heartbeatTimer = window.setInterval(() => {
		if (activeUserId == null) return;
		if (window.document.visibilityState === 'visible') {
			evaluateTlDigestActivity(activeUserId);
		}
	}, HEARTBEAT_INTERVAL_MS);
	void heartbeatTimer;
}
