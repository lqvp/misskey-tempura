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
