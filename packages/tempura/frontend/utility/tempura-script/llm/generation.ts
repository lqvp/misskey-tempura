/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { i18n } from '@/i18n.js';
import { isLLMMediaEnabled, isServerLLMPreferred } from '@tempura/frontend/utility/tempura-script/llm/preferences.js';
import { effectiveImageInputSupport } from '@tempura/frontend/utility/tempura-script/llm/model-cache.js';
import { buildDirectLlmRequestParams } from '@tempura/frontend/utility/tempura-script/llm/params.js';
import { LLM_RETRY_POLICY_BILLABLE, computeLLMRetryDelay, requestWithRetry } from '@tempura/frontend/utility/tempura-script/llm/retry.js';
import { classifyFetchResponse, computeCurrentLLMDestination, directEndpointFromUrl } from '@tempura/frontend/utility/tempura-script/llm/transport.js';
import type { GenerateLLMOptions, LLMDestination, LLMResponse } from '@tempura/frontend/utility/tempura-script/llm/types.js';

/** 直指定 API 呼び出し全体 (全試行とバックオフ待機の合計) のタイムアウト予算 */
const LLM_REQUEST_TIMEOUT_MS = 120_000;

/**
 * ユーザーコンテンツをデータとしてラップする
 */
export function wrapUserData(text: string): string {
	// 本文に終了タグを含められるため無害化する (HTML実体参照へ置換)
	const sanitized = text.replaceAll('</user_content>', '&lt;/user_content&gt;');
	return `<user_content>\n${sanitized}\n</user_content>`;
}

/**
 * 画像ファイルを data URL (base64) に変換する
 *
 * 多くの OpenAI 互換 API は image_url.url に http(s) URL と data URL の両方を受け付けるが、
 * リモート URL を取得できないプロバイダ (ローカル LLM 等) があるため、
 * ブラウザ直接呼び出しでは data URL を使う
 */
async function fileToDataUrl(url: string): Promise<string> {
	const blob = await window.fetch(url).then(res => {
		if (!res.ok) throw new Error('fetch failed');
		return res.blob();
	});
	return await new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result as string);
		reader.onerror = () => reject(new Error('read failed'));
		reader.readAsDataURL(blob);
	});
}

/**
 * サーバー提供の LLM API (notes/llm-gen) を呼び出す
 */
export async function generateViaServer(
	{ note, files, userContent, systemInstruction, signal, usagePurpose = 'other' }: GenerateLLMOptions,
	expectedDestinationId?: string,
): Promise<LLMResponse> {
	const text = wrapUserData(userContent ?? note?.text ?? '');
	const useLLMWithMedia = isLLMMediaEnabled();

	const fileUris: string[] = [];
	// NOTE: サーバー設定のモデル名はクライアントから取得できないため、
	// サーバーモードでは画像対応判定によらずメディアトグルのみで判断する。
	// モデルが画像に対応せず拒否された場合は、サーバー側がテキストだけで送り直す
	if (useLLMWithMedia) {
		for (const file of (files ?? note?.files ?? [])) {
			if (file.type.startsWith('image/') && !file.type.includes('gif')) {
				fileUris.push(file.url);
			}
		}
	}

	return await misskeyApi('notes/llm-gen', {
		purpose: usagePurpose,
		text: text,
		prompt: systemInstruction ?? '',
		fileUris: fileUris.length > 0 ? fileUris.slice(0, 4) : undefined,
		...(expectedDestinationId != null ? { expectedDestinationId } : {}),
	}, undefined, signal) as LLMResponse;
}

/**
 * 送信を確定した時点の輸送手段の記録
 *
 * 送信先 (expectedDestination) の比較だけでは、輸送手段そのものの切り替えを
 * 検出できない。例えば直指定の 1 回目が 429 で待機している間にサーバー提供モードへ
 * 切り替わると、直指定の送信先を再確認して通ってしまい、フォロワー限定の本文を
 * 切り替え後の送信先へ送ることになる。
 *
 * そこで「この後どちらで送るか」と「決定した瞬間の設定値」を組で控える。
 * サーバー側が無効なときにユーザーのキーへフォールバックする経路では、設定が
 * true (サーバー提供) のまま直指定で送るため、輸送手段と設定値は一致しない。
 * 変化の判定を輸送手段ではなく設定値との比較で行うことで、「ユーザーがこの送信の
 * ために選んだ直指定」を設定変更と誤判定しない。
 */
export interface LLMTransport {
	/** この後実際に使う輸送手段 (true = サーバー提供, false = 直指定) */
	useServerApi: boolean;
	/** 決定した瞬間の isServerLLMPreferred() */
	preferenceAtDispatch: boolean;
}

/**
 * いま送ると決めた輸送手段を記録する
 *
 * 分岐が確定した直後 (確認ダイアログの後を含む) に 1 回だけ呼ぶこと。
 * 試行のたびに記録し直すと、待機中に変わった設定を「決定時点の値」として
 * 取り込んでしまい、変更を検出できなくなる。
 */
export function captureTransport(useServerApi: boolean): LLMTransport {
	return { useServerApi, preferenceAtDispatch: isServerLLMPreferred() };
}

/**
 * 送信直前に、送信先と送信内容の前提 (公開範囲の同意など) を確認する
 *
 * 生成処理の入口だけでなく、リトライのたびに呼ぶ。待機中 (429 のバックオフ等) に
 * 同意が取り消されたり管理者が送信先を変えたりしても、その後の再送で
 * 古い前提のまま本文を送ってしまわないようにするため。
 *
 * @param options 呼び出し元が指定した期待送信先と検証フック
 * @param transport この呼び出しが送ると決めた輸送手段 (captureTransport で記録したもの)。
 *   決定した瞬間の設定値と現在値が食い違っていれば、送信せずに打ち切る
 * @param sending true なら、この直後に実際に送信する (false は確認ダイアログを出す前の事前確認)
 * @param requestDestination 直指定で「この試行が実際に POST する URL」から算出した送信先。
 *   省略時は現在の設定から算出する (サーバー提供経路と、ダイアログ前の事前確認)。
 *   設定から読み直すと、画像取得などで待機している間に接続先が変わった場合に
 *   「検証は新しい接続先、送信は古い接続先」という食い違いが起き得るため、
 *   実際に送る先が確定している経路では必ずこれを渡す
 * @returns 検証した実際の送信先 (expectedDestination / beforeSend のどちらも未指定なら undefined)
 * @throws 前提が崩れている場合は i18n.ts._tlDigest.settingsChanged
 */
export function verifyBeforeSend(
	options: Pick<GenerateLLMOptions, 'expectedDestination' | 'beforeSend'>,
	transport: LLMTransport,
	sending: boolean,
	requestDestination?: LLMDestination | null,
): LLMDestination | undefined {
	if (options.expectedDestination == null && options.beforeSend == null) return undefined;
	// 送信を決めた後に輸送手段が変わっていたら、送信先の比較では検出できない。
	// 比較するのは「決定した瞬間の設定値」: フォールバックでは設定が true のまま
	// 直指定へ進むため、輸送手段 (false) と設定値の一致を要求してはいけない。
	if (isServerLLMPreferred() !== transport.preferenceAtDispatch) {
		throw new Error(i18n.ts._tlDigest.settingsChanged);
	}
	// 送信先はこの呼び出しが実際に使う輸送手段で算出する (設定値から読み直さない)
	const actualDestination = requestDestination !== undefined
		? requestDestination
		: computeCurrentLLMDestination(transport.useServerApi);
	if (actualDestination == null) {
		throw new Error(i18n.ts._tlDigest.settingsChanged);
	}
	if (options.expectedDestination != null && actualDestination !== options.expectedDestination) {
		throw new Error(i18n.ts._tlDigest.settingsChanged);
	}
	// 実際に送る URL は生成開始時に固定される。現在の設定がその URL を指していることも
	// 確かめないと、待機中に設定が別の接続先へ変わったことを検出できない
	// (検証だけ新しい接続先を見て通り、送信は古い接続先へ飛ぶ)。
	// 直指定の接続先で比べるのは、サーバー提供が有効なままユーザーが直指定を選んだ
	// フォールバック経路でも、同じ比較で「設定が指す直指定の接続先」を確認できるため。
	if (requestDestination !== undefined && computeCurrentLLMDestination(false) !== actualDestination) {
		throw new Error(i18n.ts._tlDigest.settingsChanged);
	}
	options.beforeSend?.(actualDestination, sending);
	return actualDestination;
}

/**
 * OpenAI 互換 API (Chat Completions) をユーザーのキーで直接呼び出す
 *
 * @param verifyBeforeAttempt 送信する試行ごとに呼ぶ検証 (最後の砦。リトライ前にも再確認する)。
 *   この関数が実際に POST する URL から算出した送信先を渡す
 */
export async function generateOpenAIDirect(
	{ note, files, userContent, systemInstruction, signal, retryOnBodyFailure = false }: GenerateLLMOptions,
	verifyBeforeAttempt: (requestDestination: LLMDestination) => void,
): Promise<LLMResponse> {
	const { openaiToken, openaiBaseUrl, openaiModel } = prefer.s;
	const useLLMWithMedia = isLLMMediaEnabled();

	if (!openaiToken) {
		throw new Error(i18n.ts._llm._error.tokenMissing);
	}

	const text = wrapUserData(userContent ?? note?.text ?? '');
	const baseURL = (openaiBaseUrl?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '');
	// この試行が実際に POST する URL の送信先。設定を読み直さず、ここで固定した baseURL から
	// 作ることで、画像取得などで待機している間に設定が変わっても
	// 「検証した送信先」と「実際に送る送信先」が食い違わない
	const requestDestination = directEndpointFromUrl(baseURL);
	// モデルを空にしている場合は既定のモデルを使う
	const model = openaiModel?.trim() || 'gpt-4o-mini';

	// ユーザーコンテンツ (テキスト + 画像)
	const content: ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[] = [
		{ type: 'text', text },
	];
	if (useLLMWithMedia && effectiveImageInputSupport(model) !== 'unsupported') {
		const mediaFiles = (files ?? note?.files ?? [])
			.filter(file => file.type.startsWith('image/') && !file.type.includes('gif'))
			.slice(0, 4);
		for (const file of mediaFiles) {
			try {
				// リモート URL を取得できないプロバイダ向けに data URL で埋め込む
				content.push({ type: 'image_url', image_url: { url: await fileToDataUrl(file.url) } });
			} catch {
				// 取得に失敗した画像はスキップする
			}
		}
	}

	const requestParams = buildDirectLlmRequestParams({
		temperature: prefer.s.openaiTemperature,
		topP: prefer.s.openaiTopP,
		maxTokens: prefer.s.openaiMaxTokens,
		presencePenalty: prefer.s.openaiPresencePenalty,
		frequencyPenalty: prefer.s.openaiFrequencyPenalty,
		seed: prefer.s.openaiSeed,
		reasoningEffort: prefer.s.openaiReasoningEffort,
		extraParamsJson: prefer.s.openaiExtraParams,
	});
	if (!requestParams.ok) {
		throw new Error(i18n.ts._llm._error.invalidAdvancedParams);
	}

	const requestBody = {
		...requestParams.params,
		model,
		messages: [
			{ role: 'system', content: systemInstruction ?? '' },
			{ role: 'user', content },
		],
	};

	const body = JSON.stringify(requestBody);
	// ブラウザから直接 API を呼ぶ (サーバーは経由しない)
	// ディスパッチ前の拒否 (408 / 425 / 429) のみリトライし (5xx・接続断・本文欠落は
	// 二重課金防止のため再送しない)、失敗は既存のエラーメッセージのまま返す。
	// 応答本文の読み取りも試行の中なので、ヘッダだけ返して本文を送らないプロバイダでも
	// 全体予算 (120 秒) で打ち切られる
	const data = await requestWithRetry(
		(attemptSignal) => classifyFetchResponse(() => window.fetch(`${baseURL}/chat/completions`, {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${openaiToken}`,
				'Content-Type': 'application/json',
			},
			body,
			signal: attemptSignal,
		}), signal, attemptSignal),
		(attempt) => computeLLMRetryDelay(attempt),
		signal,
		// 120 秒は 1 回の試行ではなく全試行 + バックオフ待機の合計予算として使う
		performance.now() + LLM_REQUEST_TIMEOUT_MS,
		// 全体予算切れ: 待ち続けた結果なので CORS と同じ扱いで呼び出し元へ返す
		() => new Error(i18n.ts._llm._error.cors),
		// 1 回の試行のタイムアウト: 従来 (120 秒 1 回分) と同じ挙動を保つ
		() => new Error(i18n.ts._llm._error.cors),
		// ネットワーク層の失敗: 従来どおり CORS として扱う
		() => new Error(i18n.ts._llm._error.cors),
		{
			// chat/completions は課金される非冪等 POST。既定方針 (LLM_RETRY_POLICY_BILLABLE) に
			// 従い 408 / 425 / 429 のみ再送し、5xx・status 0・duringBody は再送しない。
			// 呼び出し元が明示した場合のみ retryOnBodyFailure を上書きする
			...LLM_RETRY_POLICY_BILLABLE,
			retryOnBodyFailure,
			// 同意の取り消しや送信先の変更は、バックオフ待機の間にも起き得る。
			// 再送する前にここで確認し、崩れていれば本文を一切送らずに打ち切る。
			// 検証には、この試行が実際に送る先 (requestDestination) を渡す
			verifyBeforeAttempt: () => verifyBeforeAttempt(requestDestination),
		},
	);

	return data as LLMResponse;
}
