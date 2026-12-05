/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ref } from 'vue';
import * as Misskey from 'misskey-js';
import { prefer } from '@/preferences.js';
import { fetchInstance } from '@/instance.js';
import { isServerLLMPreferred } from '@tempura/frontend/utility/tempura-script/llm/preferences.js';
import { parseRetryAfterMs, shouldRetryLLMStatus, toAbortError } from '@tempura/frontend/utility/tempura-script/llm/retry.js';
import type { LLMAttemptOutcome } from '@tempura/frontend/utility/tempura-script/llm/retry.js';
import type { LLMDestination } from '@tempura/frontend/utility/tempura-script/llm/types.js';

const instance = ref<Misskey.entities.MetaDetailed | null>(null);

// サーバー提供モードの判定前に初回取得の完了を待てるよう Promise を保持する
const instanceReady: Promise<void> = fetchInstance(true).then((res) => {
	instance.value = res;
}, () => {
	// 取得に失敗した場合はサーバー提供モードを無効として扱う
});

/**
 * ネットワーク層の失敗として一時的な失敗とみなすか
 *
 * window.fetch は接続断・CORS 失敗・オフラインをすべて TypeError で拒否する。
 * 冪等な GET では再送すれば回復し得るが、課金される POST では推論中の切断や
 * 送信後の CORS 失敗と接続前失敗を区別できないため policy 側で再送しない。
 * 中止は TypeError ではない (DOMException) のでここには含まれない。
 */
function isTransientNetworkError(error: unknown): boolean {
	return error instanceof TypeError;
}

/**
 * 応答本文の読み取り (response.json()) の失敗が、一過性の失敗か
 *
 * 本文のストリームが途中で切れたことを表す例外の型は環境で揺れる:
 * - ヘッダ受信後に接続が切れる (Chrome は net::ERR_CONTENT_LENGTH_MISMATCH を投げる)
 * - Chromium 系は TypeError、仕様上の EncodingError は DOMException
 * - Node の undici は TypeError をそのまま伝える
 *
 * どれも「本文が得られなかった」という点は同じで、再送すれば回復し得る。
 * 一方、本文が揃った上での JSON 構文エラー (SyntaxError) は再送しても直らないため
 * ここには含めない (呼び出し元の致命エラーとして扱う)。
 */
function isTransientBodyError(error: unknown): boolean {
	// fetch 自体の失敗と同じく TypeError は一過性
	if (isTransientNetworkError(error)) return true;
	// 本文のストリームの失敗は EncodingError (DOMException) として届く
	return error instanceof DOMException && error.name === 'EncodingError';
}

/**
 * fetch から応答本文までを取得し、リトライ可否の観点で分類する
 *
 * 本文の読み取りまでを 1 回分の試行に含めるのが要点:
 * - 応答ヘッダが届いただけでは終わらせず、本文の JSON 解釈まで待つ
 * - その間も deadlineSignal が効くので、本文を送り切らないプロバイダでも固まらない
 * - 本文の読み取り中の接続断も、ヘッダ時点の失敗と同じくリトライ対象にする
 *
 * Response の本文は 1 回しか読めないが、リトライ時は fetch ごとやり直すため
 * 常に新しい Response になる (読み終えた Response を保持して再読することは無い)。
 *
 * 副作用 (エラーメッセージの組み立て) は呼び出し元ごとに異なるため持たせない。
 *
 * 戻り値の形 (特に retryable.duringBody) はリトライ方針の入力になる契約なので、
 * 振る舞いを直接固定できるようテストから呼べるようにしている。
 *
 * @param request fetch を実行する関数 (deadlineSignal を渡すこと)
 * @param callerSignal 呼び出し元の中止シグナル。中止済みならリトライ対象にしない
 * @param deadlineSignal 試行の締切シグナル。本文の読み取り中止の原因を切り分けるのに使う
 */
export async function classifyFetchResponse(
	request: () => Promise<Response>,
	callerSignal: AbortSignal | undefined,
	deadlineSignal: AbortSignal,
): Promise<LLMAttemptOutcome> {
	let response: Response;
	try {
		response = await request();
	} catch (error) {
		// 中止はリトライせずそのまま伝える (fetch は中止時に TypeError ではなく DOMException を返す)
		if (callerSignal?.aborted) return { kind: 'fatal', error: toAbortError(callerSignal) };
		if (isTransientNetworkError(error)) {
			return { kind: 'retryable', status: 0, statusText: '', retryAfterMs: null };
		}
		return { kind: 'fatal', error };
	}

	// 成功しない応答は本文を読まない (必要になるのは Retry-After ヘッダだけ)
	if (!response.ok) {
		// 読まない本文は明示的に破棄する。放置するとブラウザが接続 (HTTP/1.1 の
		// keep-alive スロットや HTTP/2 のストリーム) を解放せず、リトライを重ねるほど
		// 同じオリジンへの同時接続を無駄に占有する。cancel は失敗しても
		// 分類結果に影響しないため、未処理の拒否にならないよう握りつぶす
		cancelUnreadBody(response);
		if (!shouldRetryLLMStatus(response.status)) {
			// 呼び出し元が中断していれば、エラー種別より中断を優先する
			if (callerSignal?.aborted) return { kind: 'fatal', error: toAbortError(callerSignal) };
			return { kind: 'fatal', status: response.status, statusText: response.statusText };
		}
		return {
			kind: 'retryable',
			status: response.status,
			statusText: response.statusText,
			retryAfterMs: parseRetryAfterMs(response.headers?.get('Retry-After')),
		};
	}

	const { status, statusText } = response;
	try {
		// 本文の読み取りも同じ試行 (同じ締切シグナル) の中で行う
		return { kind: 'success', body: await response.json() };
	} catch (error) {
		// 本文の読み取り中に呼び出し元が中断していれば、リトライせず中断を伝える
		if (callerSignal?.aborted) return { kind: 'fatal', error: toAbortError(callerSignal) };
		// 締切による中止は、「本文が来ないまま時間切れ」と「本文の途中で途切れた」の
		// どちらも一過性の失敗として扱う (リトライ可否は requestWithRetry が判断する)
		if (deadlineSignal.aborted || isTransientBodyError(error)) {
			return retryableDuringBody(status, statusText);
		}
		return { kind: 'fatal', error };
	}
}

/**
 * 読まない応答本文を破棄する
 *
 * 成功しない応答の本文は読まない (ヘッダだけ使う) が、破棄しないまま Response を
 * 捨てると、ブラウザは接続を解放しない。リトライは最大 3 回なので実害は小さいものの、
 * 同じオリジンへの接続を無駄に占有しないよう明示的に cancel する。
 *
 * cancel は既に閉じたストリームでは失敗し得るが、分類結果には影響しないため
 * 未処理の拒否にならないよう握りつぶす。
 */
function cancelUnreadBody(response: Response): void {
	void response.body?.cancel().catch((): void => { /* 破棄できなくても分類結果は変えない */ });
}

/**
 * 本文の読み取り中に失敗したことを表す retryable
 *
 * 応答ステータスは成功系 (2xx) だが本文が得られていないため、Retry-After も無い。
 * duringBody は「サーバーが要求を処理した可能性がある」ことを示す。
 */
function retryableDuringBody(status: number, statusText: string): LLMAttemptOutcome {
	return { kind: 'retryable', status, statusText, retryAfterMs: null, duringBody: true };
}

/**
 * 設定値から LLM の送信先を算出する (純粋関数)
 *
 * サーバー提供モードでもサーバー側が無効な場合はユーザー直指定へフォールバックするため、
 * 実際の送信先はサーバー側の有効状態にも依存する。
 *
 * @returns 送信先 (LLM が未設定で送信できない場合は null)
 */
export function computeLLMDestination(params: {
	useServerApi: boolean;
	serverEnabled: boolean;
	serverDestinationId?: string | null;
	token: string | null | undefined;
	baseUrl: string | null | undefined;
}): LLMDestination | null {
	if (params.useServerApi && params.serverEnabled) return `server:${params.serverDestinationId ?? ''}`;
	if (params.token == null || params.token.trim() === '') return null;
	// 同一オリジン上の別 API も区別できるよう、origin ではなく正規化した baseUrl 全体を使う
	const rawUrl = (params.baseUrl?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '');
	try {
		const url = new URL(rawUrl);
		return `direct:${url.origin}${url.pathname.replace(/\/+$/, '')}`;
	} catch {
		return `direct:${rawUrl}`;
	}
}

/** 現在保持しているサーバー情報 (未取得なら null) */
export function getServerInstanceMeta(): Misskey.entities.MetaDetailed | null {
	return instance.value;
}

/** 初回のサーバー情報取得が終わるまで待つ */
export async function waitForServerInstanceReady(): Promise<void> {
	await instanceReady;
}

/** サーバー情報を再取得する。失敗しても既存の値を残し、成否だけ返す */
export async function refreshServerInstanceMeta(): Promise<boolean> {
	try {
		instance.value = await fetchInstance(true);
		return true;
	} catch {
		return false;
	}
}

export function computeCurrentLLMDestination(useServerApi = isServerLLMPreferred()): LLMDestination | null {
	return computeLLMDestination({
		useServerApi,
		serverEnabled: instance.value?.serverOpenAIEnabled === true,
		serverDestinationId: instance.value?.serverOpenAIDestinationId,
		token: prefer.s.openaiToken,
		baseUrl: prefer.s.openaiBaseUrl,
	});
}

/**
 * 現在の設定で LLM の送信先を解決する
 * @param refresh サーバー提供モードの場合、サーバー側の接続先変更を反映するためサーバー情報を取得し直す
 */
export async function resolveLLMDestination(refresh = false): Promise<LLMDestination | null> {
	if (isServerLLMPreferred()) {
		if (refresh) {
			try {
				instance.value = await fetchInstance(true);
			} catch {
				// 取得に失敗した場合は既存のサーバー情報で判定する
			}
		} else if (instance.value == null) {
			await instanceReady;
		}
	}
	return computeCurrentLLMDestination();
}

/**
 * モデル一覧の取得に使う接続先
 *
 * キャッシュの鍵になるため、実際に取得する URL ではなく正規化した送信先を返す
 * (末尾スラッシュや省略時の既定 URL が揺れても同じ鍵になるようにする)。
 * 未設定で直指定できない場合は null (取得しない)。
 */
export function currentModelListEndpoint(): LLMDestination | null {
	const { openaiToken, openaiBaseUrl } = prefer.s;
	return computeLLMDestination({
		useServerApi: isServerLLMPreferred(),
		serverEnabled: instance.value?.serverOpenAIEnabled === true,
		serverDestinationId: instance.value?.serverOpenAIDestinationId,
		token: openaiToken,
		baseUrl: openaiBaseUrl,
	});
}

/**
 * 直指定で実際に使う baseURL から、その接続先の識別子を作る
 *
 * 設定値ではなく「実際に叩く URL」から作る。要求の途中で設定が変わっても、
 * 記録・検証する送信先と実際の送信先が食い違わないようにするため。
 * モデル一覧の取得鍵と、chat/completions の送信先検証の双方で使う。
 */
export function directEndpointFromUrl(baseURL: string): LLMDestination {
	const destination = computeLLMDestination({
		useServerApi: false,
		serverEnabled: false,
		// baseURL の正規化結果だけが欲しいので、null にならないダミーのトークンを渡す
		token: 'direct',
		baseUrl: baseURL,
	});
	// ダミーのトークンを渡しているため null にはならない (型を絞るためだけの分岐)
	return destination ?? `direct:${baseURL}`;
}

/**
 * サーバー提供モードでモデル一覧を取得する先の鍵
 *
 * 実際に問い合わせた先 (サーバー) を表す。現在の設定から算出する
 * currentModelListEndpoint() と違い、取得中に輸送手段や接続先が変わっても
 * 一覧の出所は変わらないため、応答が返った時点でもこの鍵で格納する。
 * サーバーが有効と分からない (サーバー情報が未取得・無効) 場合は、
 * どの接続先の一覧か決められないので null (キャッシュしない)。
 */
export function serverModelListEndpoint(): LLMDestination | null {
	const meta = instance.value;
	if (meta?.serverOpenAIEnabled !== true) return null;
	return `server:${meta.serverOpenAIDestinationId ?? ''}`;
}
