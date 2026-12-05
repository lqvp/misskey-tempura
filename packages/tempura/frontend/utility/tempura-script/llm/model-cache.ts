/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefer } from '@/preferences.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { isServerLLMPreferred } from '@tempura/frontend/utility/tempura-script/llm/preferences.js';
import { LLM_RETRY_POLICY_IDEMPOTENT, computeLLMRetryDelay, requestWithRetry } from '@tempura/frontend/utility/tempura-script/llm/retry.js';
import { classifyFetchResponse, currentModelListEndpoint, directEndpointFromUrl, serverModelListEndpoint } from '@tempura/frontend/utility/tempura-script/llm/transport.js';
import type { LLMDestination } from '@tempura/frontend/utility/tempura-script/llm/types.js';

/** モデル一覧取得全体 (全試行とバックオフ待機の合計) のタイムアウト予算 */
const MODEL_LIST_TIMEOUT_MS = 30_000;

/**
 * モデルの入力モダリティ情報つきモデル一覧
 */
export interface LLMModelInfo {
	id: string;
	/**
	 * 画像入力 (ビジョン) 対応の判定結果。
	 * - 'supported': 画像入力に対応していると判定できた
	 * - 'unsupported': 画像非対応と判定できた
	 * - 'unknown': 判定に必要な情報が無い
	 */
	imageInput: 'supported' | 'unsupported' | 'unknown';
	/** 判定根拠 ('field' = モダリティ情報、'name' = モデル名推測) */
	detectedBy?: 'field' | 'name';
	/** /models が返すコンテキスト長 (トークン数)。不明なら undefined */
	contextWindow?: number;
	/** reasoning/effort 系パラメータ対応のヒント。不明なら unknown */
	reasoningSupport?: 'supported' | 'unsupported' | 'unknown';
	/** サーバー提供モードでサーバー設定のモデルなら true */
	isServerModel?: boolean;
}

/** コンテキスト長が不明なモデルに使う保守的な入力文字数予算 */
export const FALLBACK_LLM_INPUT_CHAR_BUDGET = 96_000;
/** notes/llm-gen の text 上限 (131072) を超えないよう残すサーバー提供モードの上限 */
export const MAX_LLM_INPUT_CHAR_BUDGET = 128_000;
/** ユーザー自身のキーで呼ぶ直指定モードの上限。1M context モデルでは約 73% まで使う */
export const MAX_DIRECT_LLM_INPUT_CHAR_BUDGET = 768_000;

/**
 * 画像入力対応の判定パイプライン (三値)
 *
 * OpenAI 互換 /models に能力情報を載せる標準は無く、プロバイダごとに
 * フィールドが異なるため、以下の順で判定する:
 *
 * 1. `architecture.input_modalities` (OpenRouter) / `input_modalities` (DeepSeek) の配列
 * 2. `modality` 文字列 ("text+image->text" 形式、OpenRouter)
 * 3. `capabilities`:
 *    - 配列の場合は "vision" を含むか (Ollama /api/tags 相当)
 *    - オブジェクトの場合は `capabilities.vision` の boolean (Mistral, LM Studio v1)
 * 4. `type === "vlm"` (LM Studio v0)
 * 5. モデル名のパターン (最後の砦。誤検知を前提とした推測)
 * 6. いずれも情報が無ければ 'unknown'
 */
export function detectImageInputSupport(model: { id?: string; [key: string]: unknown }): 'supported' | 'unsupported' | 'unknown' {
	if (typeof model?.id !== 'string') return 'unknown';

	const record = model as Record<string, unknown>;
	const architecture = record['architecture'];
	const arch = (architecture != null && typeof architecture === 'object') ? architecture as Record<string, unknown> : null;

	// 1. input_modalities 系の配列 (OpenRouter / DeepSeek)
	const modalityArrays = [
		arch?.['input_modalities'],
		record['input_modalities'],
		record['inputModalities'],
		record['supported_input_modalities'],
	];
	for (const value of modalityArrays) {
		if (Array.isArray(value)) {
			return value.some(v => typeof v === 'string' && v.includes('image')) ? 'supported' : 'unsupported';
		}
	}

	// 2. modality 文字列 ("text+image->text" 形式)
	const modalityStr = arch?.['modality'] ?? record['modality'];
	if (typeof modalityStr === 'string') {
		const inputs = modalityStr.split('->')[0] ?? '';
		return inputs.includes('image') ? 'supported' : 'unsupported';
	}

	// 3. capabilities (配列=Ollama系、オブジェクト=Mistral/LM Studio v1系)
	const caps = record['capabilities'];
	if (Array.isArray(caps)) {
		return caps.includes('vision') ? 'supported' : 'unsupported';
	}
	if (caps != null && typeof caps === 'object') {
		const vision = (caps as Record<string, unknown>)['vision'];
		if (typeof vision === 'boolean') return vision ? 'supported' : 'unsupported';
	}

	// 4. type === 'vlm' (LM Studio v0)
	if (record['type'] === 'vlm') return 'supported';

	// 5. モデル名による推測 (誤検知を前提とした最後の砦)
	const id = model.id.toLowerCase();
	// テキスト専用系の命名は非対応と断定しない (unknown のまま)
	if (id.startsWith('whisper') || id.includes('embedding') || id.includes('rerank') || id.includes('guard')) {
		return 'unknown';
	}
	if (
		id.includes('vision') || id.includes('vl') || id.includes('llava') || id.includes('pixtral') ||
		id.includes('internvl') || id.includes('gpt-4o') || id.includes('gpt-4.1') || id.includes('gpt-5') ||
		id.includes('claude') || id.includes('gemini') || id.includes('qwen-vl') || id.includes('minicpm') ||
		id.includes('gemma-3') || id.includes('gemma-4')
	) {
		return 'supported';
	}

	// 6. 情報なし
	return 'unknown';
}

/**
 * reasoning/effort 系パラメータ対応のヒントを読む。
 *
 * OpenAI 互換 API には対応パラメータを返す標準がないため、明示的な
 * `capabilities.reasoning` や `supported_parameters` の記載がある場合だけ
 * supported/unsupported にし、それ以外は unknown にする。
 */
export function detectReasoningSupport(model: { id?: string; [key: string]: unknown }): 'supported' | 'unsupported' | 'unknown' {
	const record = model as Record<string, unknown>;
	const caps = record['capabilities'];
	if (Array.isArray(caps)) {
		if (caps.includes('reasoning')) return 'supported';
	}
	if (caps != null && typeof caps === 'object') {
		const reasoning = (caps as Record<string, unknown>)['reasoning'];
		if (typeof reasoning === 'boolean') return reasoning ? 'supported' : 'unsupported';
	}

	for (const key of ['supported_parameters', 'supportedParameters', 'parameters'] as const) {
		const value = record[key];
		if (!Array.isArray(value)) continue;
		if (value.some(item => typeof item === 'string' && (item === 'reasoning' || item === 'reasoning_effort'))) {
			return 'supported';
		}
	}
	return 'unknown';
}

function numericContextWindow(value: unknown): number | undefined {
	if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.floor(value);
	if (typeof value === 'string' && value.trim() !== '') {
		const parsed = Number(value);
		if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed);
	}
	return undefined;
}

/** プロバイダごとに異なるコンテキスト長フィールドを読む */
export function detectContextWindow(model: { id?: string; [key: string]: unknown }): number | undefined {
	const record = model as Record<string, unknown>;
	for (const key of ['context_window', 'contextWindow', 'max_context_length', 'maxContextLength', 'context_length', 'contextLength']) {
		const value = numericContextWindow(record[key]);
		if (value != null) return value;
	}
	return undefined;
}

/**
 * コンテキスト長 (トークン) から、1 回のユーザーコンテンツに使う文字数予算を計算する。
 *
 * 日本語では 1 トークンあたりの文字数が小さいため、文字数へ変換せず
 * 「コンテキストの 75% をそのまま文字数の上限」とする保守的な換算にしている。
 * 応答・システムプロンプト・JSON 制御文の余白を残すため 100% は使わない。
 */
export function inputCharBudgetFromContextWindow(contextWindow: number | undefined, maxBudget = MAX_LLM_INPUT_CHAR_BUDGET): number {
	if (contextWindow == null) return FALLBACK_LLM_INPUT_CHAR_BUDGET;
	return Math.min(maxBudget, Math.floor(contextWindow * 0.75));
}

export function toModelInfos(data: unknown[] | undefined): LLMModelInfo[] {
	return (data ?? [])
		.filter((m): m is { id?: string; [key: string]: unknown } => m != null && typeof m === 'object' && typeof (m as Record<string, unknown>)['id'] === 'string')
		.map((m) => {
			const result = detectImageInputSupport(m);
			const contextWindow = detectContextWindow(m);
			const reasoningSupport = detectReasoningSupport(m);
			return {
				id: m.id as string,
				imageInput: result,
				detectedBy: includesVisionHint(m) ? 'field' : 'name',
				...(reasoningSupport !== 'unknown' ? { reasoningSupport } : {}),
				...(contextWindow != null ? { contextWindow } : {}),
				...(m['isServerModel'] === true ? { isServerModel: true as const } : {}),
			};
		});
}

/**
 * モデルレコードに明示的なモダリティ情報 (フィールド由来の判定根拠) が含まれるか
 */
function includesVisionHint(model: Record<string, unknown>): boolean {
	const keys = ['input_modalities', 'inputModalities', 'supported_input_modalities', 'modality', 'capabilities', 'type', 'architecture'];
	return keys.some(k => k in model);
}

/**
 * 現在の接続先が指すキャッシュだけを返す
 *
 * 接続先 (base URL / サーバー提供か直指定か / サーバー側の接続先 ID) が変わると
 * 鍵が変わるため、古い接続先のモデル一覧は引けなくなる。戻り値を書き換えないこと
 * (キャッシュそのものを参照している)。
 */
function cachedModelInfosForCurrentEndpoint(): LLMModelInfo[] {
	const key = currentModelListEndpoint();
	return key == null ? [] : (modelInfoCache.get(key) ?? []);
}

/** 接続先の鍵ごとに直近のモデル一覧を覚えておく (再接続時に取り直さずに済む) */
const modelInfoCache = new Map<LLMDestination, LLMModelInfo[]>();

/**
 * 接続先の鍵ごとに、最後に結果を記録した取得の世代
 *
 * 一覧のエントリとは別に持ち、エントリを消しても減らさない (削除もしない)。
 * 世代をエントリの中に置くと、失敗でエントリを消した時点で採番が 1 に戻り、
 * 同じ鍵の新しい取得と古い取得が同じ世代を名乗れてしまう。例えば
 * 「A が取得中 → B が失敗してエントリを削除 → C が成功して格納 → A が失敗」の順では、
 * A が C の一覧を自分のものと誤認して消す。世代を独立に保てば、
 * 古い世代 (A) は新しい世代 (C) の結果に触れない。
 */
const modelInfoSequences = new Map<LLMDestination, number>();

/**
 * 取得の世代を通し番号で採番する
 *
 * サーバー提供モードは応答が返るまで鍵を決められないため、鍵ごとではなく
 * 全取得で共有する通し番号にしている。採番は「取得を始めた順」なので、
 * 先に始めた古い取得ほど小さい値になり、遅れて完了しても新しい一覧を上書きしない。
 */
let modelInfoGeneration = 0;

function nextModelInfoGeneration(): number {
	modelInfoGeneration += 1;
	return modelInfoGeneration;
}

/**
 * 1 回の取得の識別情報
 *
 * generation は取得を始めた順序、key は結果を書き込む先の接続先。
 * サーバー提供モードは取得を始めた時点で鍵を決められないため、応答が返ってから埋める。
 */
interface ModelInfosFetch {
	generation: number;
	key: LLMDestination | null;
}

/**
 * この世代が、その鍵で最後に記録された世代より新しいか
 *
 * 同じ鍵に対する世代は単調に増えるため、false ならより新しい取得が既に
 * 結果 (一覧または失敗) を記録している。古い応答でそれを上書き・削除してはいけない。
 */
function isNewerModelInfosGeneration(key: LLMDestination, generation: number): boolean {
	const latest = modelInfoSequences.get(key);
	return latest == null || generation > latest;
}

/**
 * 取得結果をキャッシュする
 *
 * より新しい取得が既に結果を残していれば書き込まない (古い応答で新しい一覧を上書きしない)
 */
function storeModelInfos(fetch: ModelInfosFetch, infos: LLMModelInfo[]): void {
	if (fetch.key == null) return;
	if (!isNewerModelInfosGeneration(fetch.key, fetch.generation)) return;
	modelInfoSequences.set(fetch.key, fetch.generation);
	modelInfoCache.set(fetch.key, infos);
}

/**
 * この取得の結果を信頼できないものとして、同じ接続先の判定を捨てる
 *
 * ただし、より新しい取得が既に結果を残していれば触らない (古い取得の失敗で、
 * 既に成功した新しい一覧を消さない)。鍵が確定していない場合も何もしない
 * (どの接続先の一覧か決められないため)。
 */
function dropModelInfos(fetch: ModelInfosFetch): void {
	if (fetch.key == null) return;
	if (!isNewerModelInfosGeneration(fetch.key, fetch.generation)) return;
	modelInfoSequences.set(fetch.key, fetch.generation);
	modelInfoCache.delete(fetch.key);
}

/**
 * 現在の設定で利用可能なモデル一覧を取得する
 *
 * - サーバー提供モード: notes/llm-models エンドポイント経由で取得
 * - ユーザー直指定モード: OpenAI 互換 API の GET {baseURL}/models を直接呼び出す
 *
 * @returns モデル情報のリスト (取得に失敗した場合は空配列)
 */
export async function fetchAvailableModels(): Promise<LLMModelInfo[]> {
	const { openaiToken, openaiBaseUrl } = prefer.s;

	if (isServerLLMPreferred()) {
		// 世代は取得を始めた時点で採番する (先に始めた取得ほど古い = 小さい)。
		// キャッシュの鍵はサーバーの接続先で、応答が返ってから確定させる:
		// 取得前に prefer.s から算出すると、この呼び出しはサーバーへ問い合わせているのに、
		// サーバー情報が未取得 (null) や直指定トークン残存の時点の鍵 (null / direct:) に
		// 結果を入れてしまい、取得中にサーバー情報が届いても反映されない。
		// 「今の設定が指す先」(currentModelListEndpoint) ではなく「実際に問い合わせた先」を
		// 使うのは、取得中に輸送手段が切り替わっても一覧の出所は変わらないため。
		// 応答時点でサーバーが有効と分からなければキャッシュしない
		const generation = nextModelInfoGeneration();
		try {
			const res = await misskeyApi('notes/llm-models', {});
			const infos = toModelInfos(res.models);
			storeModelInfos({ generation, key: serverModelListEndpoint() }, infos);
			return infos;
		} catch {
			dropModelInfos({ generation, key: serverModelListEndpoint() });
			return [];
		}
	}

	if (!openaiToken) return [];

	// ユーザー直指定モード: ブラウザから直接取得する (サーバーは経由しない)
	// 鍵はこの呼び出しが実際に使う baseURL から作る (設定を読み直さない。取得中に
	// 接続先が変わっても、結果は送った先に紐づける)
	const baseURL = (openaiBaseUrl?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '');
	const modelListFetch: ModelInfosFetch = { generation: nextModelInfoGeneration(), key: directEndpointFromUrl(baseURL) };
	try {
		// 一覧取得も一時的な失敗 (429 / 5xx 等) で空配列に落とさないようリトライする
		// 本文 (JSON) の読み取りも試行の中なので、本文が届かないまま固まることはない
		const data = await requestWithRetry(
			(attemptSignal) => classifyFetchResponse(() => window.fetch(`${baseURL}/models`, {
				method: 'GET',
				headers: {
					Authorization: `Bearer ${openaiToken}`,
				},
				signal: attemptSignal,
			}), undefined, attemptSignal),
			(attempt) => computeLLMRetryDelay(attempt),
			undefined,
			performance.now() + MODEL_LIST_TIMEOUT_MS,
			// 失敗はすべて外側の catch で空配列に落とすためメッセージは区別しない
			() => new Error('fetch failed'),
			() => new Error('fetch failed'),
			() => new Error('fetch failed'),
			// GET /models は冪等で課金されないため、本文の欠落も再送してよい
			LLM_RETRY_POLICY_IDEMPOTENT,
		) as { data?: { id?: string }[] } | null;
		const infos = toModelInfos(data?.data);
		storeModelInfos(modelListFetch, infos);
		return infos;
	} catch {
		// CORS 等でブラウザから直接取得できない場合
		dropModelInfos(modelListFetch);
		return [];
	}
}

/**
 * 現在の接続先・選択モデルから、1 回のユーザーコンテンツに使う文字数予算を返す。
 *
 * サーバー提供モードでは notes/llm-models が isServerModel を返す。未取得や判別失敗時は
 * コンテキスト長不明として保守的な既定値へ倒す (送信自体は行わず、予算計算だけの helper)。
 */
export async function resolveCurrentInputCharBudget(): Promise<number> {
	let infos = cachedModelInfosForCurrentEndpoint();
	if (infos.length === 0) {
		for (let attempt = 0; attempt < 3; attempt++) {
			const endpointBeforeFetch = currentModelListEndpoint();
			const useServerApiBeforeFetch = isServerLLMPreferred();
			const fetched = await fetchAvailableModels();

			if (endpointBeforeFetch === currentModelListEndpoint() && useServerApiBeforeFetch === isServerLLMPreferred()) {
				infos = fetched;
				break;
			}

			// 取得中に接続先が変わった場合、古い接続先のコンテキスト長で予算を決めない。
			// 既に新しい接続先の一覧があればそれを使い、なければ現在の接続先で取り直す。
			infos = cachedModelInfosForCurrentEndpoint();
			if (infos.length > 0) break;
			if (attempt === 2) throw new Error('LLM endpoint changed while fetching models');
		}
	}

	const useServerApi = isServerLLMPreferred();
	const selected = useServerApi
		? infos.find((model) => model.isServerModel === true)
		: infos.find((model) => model.id === (prefer.s.openaiModel?.trim() || 'gpt-4o-mini'));

	return inputCharBudgetFromContextWindow(
		selected?.contextWindow,
		useServerApi ? MAX_LLM_INPUT_CHAR_BUDGET : MAX_DIRECT_LLM_INPUT_CHAR_BUDGET,
	);
}

/**
 * 選択中のモデルの実効的な画像入力対応
 *
 * ユーザーが「画像対応とみなす」設定 (openaiForceImageInput) を有効にしている場合は
 * 判定結果に関わらず supported として扱う
 */
export function effectiveImageInputSupport(modelId: string): 'supported' | 'unsupported' | 'unknown' {
	if (prefer.s.openaiForceImageInput) return 'supported';
	// モデル一覧取得時に判定済みの情報があればそれを使う。
	// 現在の接続先の一覧だけを見るので、接続先を変えた後に古い判定 (別プロバイダの
	// モデル名の推測結果) を引きずることはない
	const cached = cachedModelInfosForCurrentEndpoint().find((m) => m.id === modelId);
	if (cached != null) return cached.imageInput;
	return detectImageInputSupport({ id: modelId });
}
