/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import type { LLMResponse } from '@/utility/tempura-script/llm-response.js';

export type { LLMResponse };

export type LlmUsagePurpose = 'note-summary' | 'note-translation' | 'profile-summary' | 'text-transform' | 'tl-digest' | 'post-review' | 'notification-digest' | 'other';

/**
 * LLM の実際の送信先を表す識別子
 * - 'server:<id>': サーバー提供の LLM API (notes/llm-gen)。id はサーバー側の接続先ごとに変わる
 * - 'direct:<baseUrl>': ブラウザから直接呼び出す OpenAI 互換 API
 */
export type LLMDestination = `server:${string}` | `direct:${string}`;

export interface GenerateLLMOptions {
	note?: Misskey.entities.Note;
	/** note を持たない下書きレビューなどで画像だけを送るための添付ファイル */
	files?: Misskey.entities.DriveFile[];
	userContent?: string;
	systemInstruction?: string;
	/** サーバー提供LLMの利用統計に使う用途 (直指定APIでは送信されない) */
	usagePurpose?: LlmUsagePurpose;
	/** 中止用シグナル (キャンセル時に HTTP 要求そのものを中断する) */
	signal?: AbortSignal;
	/**
	 * 送信直前に期待する送信先 (一致しない場合は設定変更とみなして送信を中止する)
	 * followers 同意など送信先に紐づく処理が、送信中の設定変更で別先へ送るのを防ぐ
	 */
	expectedDestination?: LLMDestination;
	/**
	 * 実際に送信する直前 (確認ダイアログの後を含む) に同期的に呼ばれる。
	 * 送信内容の前提 (公開範囲の同意など) が崩れていれば例外を投げて送信を中止する。
	 *
	 * リトライの各試行の直前にも毎回呼ばれる (待機中に同意が取り消された場合など)。
	 * 例外を投げると本文は送られず、リトライも打ち切る
	 */
	/** @param sending true なら、この直後に実際に送信する (false は確認ダイアログを出す前の事前確認) */
	beforeSend?: (destination: LLMDestination, sending: boolean) => void;
	/**
	 * 応答本文の読み取り中の失敗 (2xx のヘッダを受けた後に本文の転送が途切れた場合) を再送するか
	 *
	 * 既定は false。2xx が返っている以上プロバイダは要求を受け付けて生成を完了しており
	 * (多くの場合すでに課金済み)、再送すると 1 回の操作で二重の完了を要求することになるため。
	 * 課金されず冪等な要求 (GET /models) でのみ true にする。
	 * 408 / 425 / 429 などのディスパッチ前の拒否はこの設定に関わらず再送し、
	 * 5xx や接続断 (status 0) は二重課金防止のため POST では再送しない。
	 */
	retryOnBodyFailure?: boolean;
}
