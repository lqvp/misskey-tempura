/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { i18n } from '@/i18n.js';

/**
 * 一時的な失敗としてリトライする HTTP ステータス (冪等な GET /models 用)
 *
 * 408 / 425 / 429 / 5xx は LLM プロバイダで日常的に起きる一過性の失敗なので、
 * 課金されず冪等な要求 (GET /models) では再試行するに値する。
 * 一方 400 (リクエスト不正) / 401・403 (認証) / 404 (エンドポイント無し) / 422 (検証エラー) は
 * 再送しても必ず同じ結果になるため、ここには含めない。
 */
const LLM_RETRYABLE_STATUSES: ReadonlySet<number> = new Set([
	408, // Request Timeout
	425, // Too Early
	429, // Too Many Requests
	500, // Internal Server Error
	502, // Bad Gateway
	503, // Service Unavailable
	504, // Gateway Timeout
]);

/**
 * 課金される非冪等な POST (/chat/completions) でリトライを許可する HTTP ステータス
 *
 * 408 / 425 / 429 のようなディスパッチ前の拒否のみを再送対象にする。
 * 5xx (500 / 502 / 503 / 504) はゲートウェイタイムアウトや上流プロキシ障害などで、
 * プロバイダがすでに推論を実行・課金した後に返り得るため除外する
 * (サーバー側 notes/llm-gen.ts の「推論後に課金される 5xx では再送しない」と方針を揃える)。
 */
const LLM_BILLABLE_RETRYABLE_STATUSES: ReadonlySet<number> = new Set([
	408, // Request Timeout
	425, // Too Early
	429, // Too Many Requests
]);

/** 試行回数の上限 (初回 + リトライ2回) */
export const LLM_MAX_ATTEMPTS = 3;

/** バックオフの基準遅延 (1 回目のリトライ) */
const LLM_RETRY_BASE_DELAY_MS = 500;

/**
 * 自前で計算するバックオフ遅延の上限
 *
 * サーバーが Retry-After で指定した待機時間には適用しない (サーバーの指示を
 * 短縮すると、待てと言われた時間より早く再送してレート制限を悪化させるため)。
 */
const LLM_RETRY_MAX_DELAY_MS = 8_000;

/**
 * Retry-After の HTTP-date として受け付ける形 (IMF-fixdate)
 *
 * RFC 9110 §10.2.3 の Retry-After は「delay-seconds か HTTP-date」で、HTTP-date の
 * 推奨形は IMF-fixdate。Date.parse は ISO 8601 なども解釈してしまうため、
 * 解釈の前にこの形を要求して「Retry-After ではない日付」を弾く。
 * 廃止形 (RFC 850 / asctime) も仕様上は許されるが実際にはほぼ現れないため、
 * 誤解釈を避けることを優先して受け付けない (解釈できなければ通常のバックオフに任せる)。
 */
const HTTP_DATE_PATTERN = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/**
 * 再送しても成功し得る HTTP ステータスか
 */
export function shouldRetryLLMStatus(status: number): boolean {
	return LLM_RETRYABLE_STATUSES.has(status);
}

/**
 * リトライ前に待つ時間 (full jitter つき指数バックオフ)
 *
 * 指数バックオフだけだと、同じ障害で同時に失敗したクライアントが一斉に再送して
 * 再び失敗する (thundering herd)。そのため 0〜上限の一様乱数でばらつかせる。
 *
 * @param attempt 0 始まりの試行番号 (0 が初回、1 が最初のリトライ)
 * @param random 0 以上 1 未満の乱数を返す関数 (テストで決定的にするため差し替え可能)
 * @returns 待機時間 (ミリ秒)。上限で頭打ちにする
 */
export function computeLLMRetryDelay(attempt: number, random: () => number = Math.random): number {
	const exponent = Math.max(0, Math.floor(attempt));
	const ceiling = Math.min(LLM_RETRY_BASE_DELAY_MS * (2 ** exponent), LLM_RETRY_MAX_DELAY_MS);
	return Math.floor(random() * ceiling);
}

/**
 * リトライを判断するための、1 回の試行結果
 *
 * 応答本文の読み取り (response.json()) も 1 回分の試行に含める。ブラウザの fetch は
 * 応答ヘッダの到着で解決し、本文は後からストリームとして読むため、本文の読み取りを
 * 試行の外へ出すと、締切シグナルもリトライ判定も届かないまま固まり得る。
 * そのため成功時は Response そのものではなく、読み取り済みの本文を返す。
 */
export type LLMAttemptOutcome =
	/** 応答本文まで読み終えた成功 (body は JSON として解釈済み) */
	| { kind: 'success'; body: unknown }
	/**
	 * 冪等な要求であれば再送で回復し得る失敗
	 *
	 * - status: HTTP のステータス。ネットワーク層の失敗 (fetch の reject) は 0、
	 *   本文の読み取り中の失敗は応答ヘッダの 2xx ステータスになる。
	 * - retryAfterMs: サーバー指定の待機時間 (Retry-After が無ければ null)
	 * - duringBody: 本文の読み取り中に失敗したか。false / 省略は応答ヘッダの時点での失敗。
	 *   duringBody・status 0・5xx を実際に再送するかは requestWithRetry の policy が判断する
	 *   (課金される POST では二重課金防止のためいずれも再送しない。詳細は LLMRetryPolicy 参照)。
	 */
	| { kind: 'retryable'; status: number; statusText: string; retryAfterMs: number | null; duringBody?: boolean }
	/** 再送しても成功し得ない失敗。status があれば HTTP の失敗、無ければ例外そのもの */
	| { kind: 'fatal'; status?: number; statusText?: string; error?: unknown };

/**
 * HTTP の失敗を、呼び出し元へ返すエラーに変換する
 *
 * 従来のエラーメッセージ (i18n の api + ステータス) をそのまま保つ。
 */
function toLLMHttpError(status: number, statusText: string): Error {
	return new Error(i18n.ts._llm._error.api + `${status} ${statusText}`);
}

/**
 * Retry-After ヘッダをミリ秒に変換する
 *
 * RFC 9110 の 2 形式をどちらも解釈する:
 * - delay-seconds (`Retry-After: 30`)
 * - HTTP-date (`Retry-After: Wed, 21 Oct 2026 07:28:00 GMT`)
 *
 * HTTP-date は IMF-fixdate の形に限定する (`Date.parse` は ISO 8601 も通してしまい、
 * 形式違いの日付を「遠い将来の待機」と誤解釈するため)。
 *
 * 解釈できない値・負の値は「指定なし」(null) として扱い、指数バックオフに任せる。
 * 返す値はサーバーの指示そのままで、上限では頭打ちにしない (呼び出し元が予算と比較する)。
 *
 * @param header ヘッダ値 (前後の空白は無視する)
 * @param now 現在時刻 (HTTP-date 形式の経過時間を測る基準。テストで固定できるようにする)
 * @returns 待機時間 (ミリ秒)。指定が無い/解釈できない/負の値なら null
 */
export function parseRetryAfterMs(header: string | null | undefined, now: number = Date.now()): number | null {
	const value = header?.trim();
	if (value == null || value === '') return null;

	// delay-seconds は数字だけの形式に限定する (Number() は '0x10' や '1e3' も通してしまう)
	if (/^\d+$/.test(value)) {
		const seconds = Number(value);
		return Number.isFinite(seconds) ? seconds * 1000 : null;
	}

	// HTTP-date は IMF-fixdate の形だけを受け付ける。
	// Date.parse は ISO 8601 ("2027-01-01" や "2027-01-01T00:00:00Z") も通してしまうが、
	// これは Retry-After の正しい形式ではない。素通しすると誤った日付が「遠い将来」として
	// 解釈され、通常のバックオフなら回復できるはずの要求が予算超過で即失敗してしまう。
	if (!HTTP_DATE_PATTERN.test(value)) return null;
	const date = Date.parse(value);
	if (!Number.isFinite(date)) return null;
	const deltaMs = date - now;
	if (deltaMs < 0) return null;
	return deltaMs;
}

/**
 * 中止済みシグナルを「中止された」ことを表す例外にして返す
 */
export function toAbortError(signal: AbortSignal): unknown {
	return signal.reason ?? new DOMException('Aborted', 'AbortError');
}

/**
 * 中止を待機でなく例外として受け取れるよう、Promise をシグナルに結びつける
 *
 * AbortSignal.timeout() のタイマーは vitest の fake timers では進まず、
 * 全体予算のテストが実時間待ちになってしまう。そのためタイムアウトは setTimeout で
 * 自前管理し、ここでは「シグナルの発火」→「待機 Promise の reject」だけを担う。
 */
function abortableWait<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
	if (signal.aborted) {
		promise.catch(() => { /* 中止しても未処理の拒否を出さない */ });
		return Promise.reject(toAbortError(signal));
	}
	return new Promise<T>((resolve, reject) => {
		const onAbort = () => {
			reject(toAbortError(signal));
		};
		signal.addEventListener('abort', onAbort, { once: true });
		promise.then((value) => {
			signal.removeEventListener('abort', onAbort);
			resolve(value);
		}, (error: unknown) => {
			signal.removeEventListener('abort', onAbort);
			reject(error);
		});
	});
}

/**
 * 待てる残り時間で打ち切るシグナルを作る
 *
 * setTimeout で管理する理由は abortableWait のコメント参照。
 *
 * @param remainingMs 待てる残り時間
 */
function startRequestDeadline(remainingMs: number): { signal: AbortSignal; dispose: () => void } {
	const controller = new AbortController();
	const timer = window.setTimeout(() => {
		// reason は省略し、どの経路でも「中止」として扱えるようにする
		controller.abort();
	}, remainingMs);
	return {
		signal: controller.signal,
		dispose: () => window.clearTimeout(timer),
	};
}

/**
 * リトライ方針 (1 回の要求の性質から決まる。呼び出し元ごとに異なる)
 */
export interface LLMRetryPolicy {
	/** 再送を許可する HTTP ステータス (省略時は安全な既定値 LLM_BILLABLE_RETRYABLE_STATUSES: 408 / 425 / 429) */
	retryableStatuses?: ReadonlySet<number>;
	/** ネットワーク層の失敗 (status 0 / TypeError) を再送するか */
	retryOnNetworkError?: boolean;
	/** 応答本文の読み取り中の失敗 (duringBody) を再送するか */
	retryOnBodyFailure?: boolean;
	/**
	 * 実際にバイトを送る直前に呼ばれる検証フック
	 *
	 * 試行ごとに毎回呼ぶ。同意や送信先の前提は待機中にも変わり得るため、
	 * 一度だけ確認して再送すると、取り消された同意のまま本文を送ってしまう。
	 * 例外を投げた場合は送信せず、リトライも打ち切って呼び出し元へ伝える。
	 */
	verifyBeforeAttempt?: () => void;
}

/**
 * 課金される非冪等な POST (/chat/completions) 用のリトライ方針
 *
 * ディスパッチ前の拒否 (408 / 425 / 429) のみを再送し、5xx・ネットワーク層の失敗
 * (status 0 / TypeError)・本文の欠落 (duringBody) は二重課金防止のため再送しない。
 */
export const LLM_RETRY_POLICY_BILLABLE: LLMRetryPolicy = {
	retryableStatuses: LLM_BILLABLE_RETRYABLE_STATUSES,
	retryOnNetworkError: false,
	retryOnBodyFailure: false,
};

/**
 * 冪等で安価な GET (/models) 用のリトライ方針
 *
 * 課金されず冪等なため、408 / 425 / 429 / 5xx・ネットワーク層の失敗・本文欠落の
 * いずれの一過性エラーも再送してよい。
 */
export const LLM_RETRY_POLICY_IDEMPOTENT: LLMRetryPolicy = {
	retryableStatuses: LLM_RETRYABLE_STATUSES,
	retryOnNetworkError: true,
	retryOnBodyFailure: true,
};

/**
 * リトライを挟みつつ 1 つの HTTP 要求を実行する
 *
 * ループの進み方は横断的な関心事 (試行回数・待機中の中止・全体予算) なので、
 * 呼び出し元ごとの HTTP の手順は 1 試行分のコールバックとして受け取る。
 *
 * 再送可否の線引きは policy に委ねる。非ストリーミングの POST /chat/completions は
 * 非冪等で課金されるため、二重課金を防ぐ目的で以下は再送しない:
 * - 5xx (500 / 502 / 503 / 504): ゲートウェイタイムアウトや上流プロキシ障害など、
 *   プロバイダがすでに推論を実行・課金した後に返り得る (サーバー側 notes/llm-gen.ts と同方針)。
 * - status 0 (TypeError のネットワーク失敗): ブラウザの fetch では接続前の失敗と
 *   推論中の切断・送信後の CORS 拒否を区別できない。
 * - duringBody (2xx ヘッダ受信後の本文読み取り失敗): プロバイダが要求を受け付けて
 *   生成を完了した後に本文の転送だけが途切れている。
 * そのため課金 POST ではディスパッチ前の拒否 (408 / 425 / 429) のみを再送し、
 * 冪等な GET (/models) ではすべての一過性エラーを再送する。
 *
 * @param attemptRequest 1 回分の試行 (締切シグナルを受け取り、応答本文まで読み切って結果を分類して返す)
 * @param delayFor サーバーが Retry-After を返さないときの待機時間を決める (試行番号は 0 始まり)
 * @param signal 呼び出し元の中止シグナル
 * @param deadline 全体予算の期限 (performance.now() と同じ時間軸のミリ秒)
 * @param handleBudgetExhausted 全体予算を使い切ったときに投げる例外を作る
 * @param handleAttemptTimeout 1 回の試行が上限に達したときに投げる例外を作る
 * @param handleNetworkFailure ネットワーク層の失敗でリトライを使い切ったときに投げる例外を作る
 * @param policy 再送の方針と、試行ごとの送信前検証
 * @returns 成功した試行の応答本文 (リトライ後ならその最後の応答)
 * @throws 中止された場合は中止理由、リトライ不能・試行回数超過・予算超過の場合はその例外。
 *   policy.verifyBeforeAttempt が投げた例外はそのまま伝える
 */
export async function requestWithRetry(
	attemptRequest: (signal: AbortSignal) => Promise<LLMAttemptOutcome>,
	delayFor: (attempt: number) => number,
	signal: AbortSignal | undefined,
	deadline: number,
	handleBudgetExhausted: () => unknown,
	handleAttemptTimeout: () => unknown,
	handleNetworkFailure: () => unknown,
	policy: LLMRetryPolicy = LLM_RETRY_POLICY_BILLABLE,
): Promise<unknown> {
	for (let attempt = 0; ; attempt++) {
		if (signal?.aborted) throw toAbortError(signal);

		// 送信する試行ごとに毎回検証する。待機中に同意や送信先が変わっていれば、
		// 本文 (フォロワー限定のノート本文を含み得る) を一切送らずに打ち切る。
		policy.verifyBeforeAttempt?.();

		const remaining = deadline - performance.now();
		if (remaining <= 0) throw handleBudgetExhausted();
		// 残り予算ちょうどで打ち切るので、単発の試行も全体予算を超えて待たない
		const requestScope = startRequestDeadline(remaining);

		let outcome: LLMAttemptOutcome;
		try {
			const attemptSignal = signal != null ? AbortSignal.any([signal, requestScope.signal]) : requestScope.signal;
			outcome = await abortableWait(attemptRequest(attemptSignal), attemptSignal);
		} catch (error) {
			// 呼び出し元の中断が最優先 (予算超過との同時発火でも中断として扱う)
			if (signal?.aborted) throw toAbortError(signal);
			// タイムアウト以外の失敗 (fetch の reject など) は元の例外を伝える
			if (!requestScope.signal.aborted) throw error;
			throw handleAttemptTimeout();
		} finally {
			requestScope.dispose();
		}

		switch (outcome.kind) {
			case 'success':
				return outcome.body;
			case 'fatal':
				// 呼び出し元が中断した場合は、分類に関わらず中断を優先して伝える
				if (signal?.aborted) throw toAbortError(signal);
				if (outcome.error != null) throw outcome.error;
				throw toLLMHttpError(outcome.status ?? 0, outcome.statusText ?? '');
			case 'retryable': {
				// ネットワーク層の失敗でシグナル付きの reject が来た場合は既に中止済み
				if (signal?.aborted) throw toAbortError(signal);
				// 本文が得られなかった失敗は、ステータスが成功系でもネットワーク層の失敗として扱う
				// (従来のメッセージ (CORS) をそのまま保つ)
				const exhausted = (): unknown => outcome.status === 0 || outcome.duringBody === true ? handleNetworkFailure() : toLLMHttpError(outcome.status, outcome.statusText);
				// 本文の欠落は「応答ヘッダが 2xx で返った後」の失敗のため、
				// 課金される要求では policy に従って即座に失敗させる (従来の CORS メッセージを保つ)。
				if (outcome.duringBody === true && policy.retryOnBodyFailure !== true) {
					throw handleNetworkFailure();
				}
				// ネットワーク層の失敗 (status 0 / TypeError) は、課金される POST では
				// 接続前失敗と推論中切断を区別できないため policy に従って再送しない。
				if (outcome.status === 0 && outcome.duringBody !== true && policy.retryOnNetworkError !== true) {
					throw handleNetworkFailure();
				}
				// policy が許可していない HTTP ステータス (課金 POST における 5xx 等) は再送しない。
				// 省略時は fail-closed として課金 POST 向けの既定セット (408 / 425 / 429) に倒す。
				if (outcome.status !== 0 && outcome.duringBody !== true && !(policy.retryableStatuses ?? LLM_BILLABLE_RETRYABLE_STATUSES).has(outcome.status)) {
					throw toLLMHttpError(outcome.status, outcome.statusText);
				}
				// 試行回数を使い切ったら、最後の失敗をそのまま返す
				// (ネットワーク層の失敗は status 0 なので、呼び出し元ごとのネットワークエラーに変換する)
				if (attempt >= LLM_MAX_ATTEMPTS - 1) throw exhausted();

				// サーバーが待機時間を指定した場合はその値をそのまま守る (自前の上限では頭打ちにしない)。
				// 指定が無いときだけ、自前の指数バックオフ (+ full jitter) と上限を使う。
				const delay = outcome.retryAfterMs ?? delayFor(attempt);

				// 待つと全体予算を超過するなら、切り詰めて早く再送せず即座に失敗させる
				// (サーバーの指示より早く再送すると、レート制限をかえって悪化させる)
				if (deadline - performance.now() <= delay) {
					throw exhausted();
				}

				// 待機時間が 0 なら即座に再送する。0 は「待たなくてよい」の意味であり
				// (Retry-After: 0 は合法で、full jitter の乱数が 0 を引くこともある)、
				// ここで諦めると待つ必要が無いのにリトライを捨ててしまう。
				// 無限ループにはならない (この時点で attempt はまだ上限未満で、
				// 周回ごとに増えるため必ず LLM_MAX_ATTEMPTS で打ち切られる)
				if (delay > 0) {
					await waitForRetry(delay, signal);
				}
				break;
			}
		}
	}
}

/**
 * リトライ前の待機 (中止されたら即座に拒否する)
 */
function waitForRetry(delayMs: number, signal: AbortSignal | undefined): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		if (signal == null) {
			window.setTimeout(resolve, delayMs);
			return;
		}
		if (signal.aborted) {
			reject(toAbortError(signal));
			return;
		}
		const onAbort = () => {
			window.clearTimeout(timer);
			reject(toAbortError(signal));
		};
		const timer = window.setTimeout(() => {
			signal.removeEventListener('abort', onAbort);
			resolve();
		}, delayMs);
		signal.addEventListener('abort', onAbort, { once: true });
	});
}
