/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * REST snapshot による baseline 初期化と、初期化中に届いた最新 payload の
 * 1件だけの遅延適用を管理する。失敗時は WebSocket 初回 payload を baseline にできるよう、
 * ready にはしない。
 */
export class BaselineCoordinator<TPayload> {
	private ready = false;
	private loading: Promise<boolean> | null = null;
	private pending: TPayload | null = null;
	private generation = 0;

	public constructor(private readonly flushPending: (payload: TPayload) => void) {}

	public initialize(load: () => Promise<boolean>): void {
		if (this.ready || this.loading != null) return;

		const generation = this.generation;
		this.loading = Promise.resolve()
			.then(load)
			.then(ok => {
				if (generation === this.generation && ok) this.ready = true;
				return ok;
			})
			.catch(() => false)
			.finally(() => {
				if (generation !== this.generation) return;
				this.loading = null;
				const pending = this.pending;
				this.pending = null;
				if (pending != null) this.flushPending(pending);
			});
	}

	/** baseline 読み込み中なら payload を最新1件だけ保留し、呼び出し側の処理を止める。 */
	public deferIfLoading(payload: TPayload): boolean {
		if (this.ready || this.loading == null) return false;
		this.pending = payload;
		return true;
	}

	public markReady(): void {
		this.ready = true;
	}

	public isReady(): boolean {
		return this.ready;
	}

	public reset(): void {
		this.generation += 1;
		this.ready = false;
		this.loading = null;
		this.pending = null;
	}
}

export type EmptySnapshotState = Record<string, never>;

export type TrackedSnapshotEntry<TState = EmptySnapshotState> = {
	signature: string;
	notified: boolean;
	updatedAt: number;
	lastNotifiedAt: number | null;
	state: TState;
};

export type SnapshotRecord<TState = EmptySnapshotState> = {
	key: string;
	signature: string;
	state: TState;
};

export type SnapshotTransition<TState = EmptySnapshotState> = {
	key: string;
	changed: boolean;
	prior: Readonly<TrackedSnapshotEntry<TState>> | undefined;
	current: Readonly<TrackedSnapshotEntry<TState>>;
};

export type SnapshotDiffTrackerOptions = {
	maxEntries: number;
	ttlMs?: number;
	/** true のとき TTL ちょうどの entry も期限切れにする。既定は現行のイベント追跡と同じく超過時だけ期限切れ。 */
	expireAtTtl?: boolean;
};

/**
 * snapshot 差分追跡に共通な、signature・通知済み時刻・TTL/prune の純粋な状態遷移だけを持つ。
 * payload の解釈、通知条件、通知実行は feed 側の strategy に残す。
 */
export class SnapshotDiffTracker<TState = EmptySnapshotState> {
	private readonly entries = new Map<string, TrackedSnapshotEntry<TState>>();

	public constructor(private readonly options: SnapshotDiffTrackerOptions) {}

	/** signature が変わった entry だけを更新し、通知済み情報は引き継ぐ。 */
	public record(input: SnapshotRecord<TState>, now: number): SnapshotTransition<TState> {
		const prior = this.entries.get(input.key);
		if (prior?.signature === input.signature) {
			return { key: input.key, changed: false, prior, current: prior };
		}

		const current: TrackedSnapshotEntry<TState> = {
			signature: input.signature,
			notified: prior?.notified ?? false,
			updatedAt: now,
			lastNotifiedAt: prior?.lastNotifiedAt ?? null,
			state: input.state,
		};
		this.entries.set(input.key, current);
		return { key: input.key, changed: true, prior, current };
	}

	/** baseline 取得結果を通知判定なしでそのまま追跡状態へ入れる。 */
	public remember(records: Iterable<SnapshotRecord<TState>>, now: number): void {
		for (const record of records) {
			const prior = this.entries.get(record.key);
			this.entries.set(record.key, {
				signature: record.signature,
				notified: prior?.notified ?? false,
				updatedAt: now,
				lastNotifiedAt: prior?.lastNotifiedAt ?? null,
				state: record.state,
			});
		}
	}

	public get(key: string): Readonly<TrackedSnapshotEntry<TState>> | undefined {
		return this.entries.get(key);
	}

	public snapshot(): ReadonlyMap<string, Readonly<TrackedSnapshotEntry<TState>>> {
		return new Map(this.entries);
	}

	public markNotified(
		key: string,
		now: number,
		options: { touchUpdatedAt?: boolean } = {},
	): Readonly<TrackedSnapshotEntry<TState>> | undefined {
		const entry = this.entries.get(key);
		if (entry == null) return undefined;
		const next = {
			...entry,
			notified: true,
			lastNotifiedAt: now,
			updatedAt: options.touchUpdatedAt ? now : entry.updatedAt,
		};
		this.entries.set(key, next);
		return next;
	}

	public updateState(key: string, state: TState): Readonly<TrackedSnapshotEntry<TState>> | undefined {
		const entry = this.entries.get(key);
		if (entry == null) return undefined;
		const next = { ...entry, state };
		this.entries.set(key, next);
		return next;
	}

	public prune(now: number, ttlMs = this.options.ttlMs): void {
		if (ttlMs != null) {
			for (const [key, entry] of this.entries) {
				const age = now - entry.updatedAt;
				if (this.options.expireAtTtl ? age >= ttlMs : age > ttlMs) this.entries.delete(key);
			}
		}
		while (this.entries.size > this.options.maxEntries) {
			const oldest = this.entries.keys().next().value;
			if (oldest == null) break;
			this.entries.delete(oldest);
		}
	}

	public reset(): void {
		this.entries.clear();
	}
}
