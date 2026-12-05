/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type TlDigestVisibility = 'public' | 'public_non_ltl' | 'home' | 'followers';

export const SELECTABLE_TL_DIGEST_VISIBILITIES: readonly TlDigestVisibility[] = [
	'public',
	'home',
	'public_non_ltl',
	'followers',
] as const;

export const DEFAULT_TL_DIGEST_VISIBILITIES: readonly TlDigestVisibility[] = [
	'public',
	'home',
] as const;

export type TlDigestCwMode = 'cwOnly' | 'exclude' | 'include';

/** ユーザー単位フィルタの種類。off: 制限なし / block: 指定ユーザーを除外 / allow: 指定ユーザーのみ対象 */
export type TlDigestUserFilterMode = 'off' | 'block' | 'allow';

/** ユーザー単位フィルタで扱うユーザー数の上限 (設定 UI と保存サイズの暴走を防ぐ) */
export const MAX_TL_DIGEST_FILTER_USERS = 100;

export interface TlDigestFilterOptions {
	meId?: string | null;
	allowedVisibilities?: readonly string[];
	cwMode?: TlDigestCwMode;
	includeRenotes?: boolean;
	mutedWords?: Array<string | string[]>;
	hardMutedWords?: Array<string | string[]>;
	/** ユーザー単位フィルタの種類 */
	userFilterMode?: TlDigestUserFilterMode;
	/** block: 除外するユーザー / allow: このユーザーだけを対象にする */
	userFilterUserIds?: readonly string[];
	maxNoteChars?: number;
	maxPreparedNotes?: number;
}

export interface PreparedDigestNote {
	seqId: string;
	noteId: string;
	username: string;
	createdAt: string;
	line: string;
	renoteCount: number;
}

export interface TlDigestTopicRef {
	seqId: string;
	noteId: string;
	username: string;
}

export interface TlDigestTopic {
	title: string;
	summary: string;
	noteIds: string[];
	refs: TlDigestTopicRef[];
}

export interface ParsedTlDigest {
	topics: TlDigestTopic[];
	fallbackText: string | null;
}

export interface TlDigestResult {
	topics: TlDigestTopic[];
	fallbackText: string | null;
	noteCount: number;
	/** 走査上限に達して全期間を確認できなかった場合 true */
	scanTruncated?: boolean;
	generatedAt: number;
	since: number;
	until: number;
}

export interface RunTlDigestOptions {
	since: number;
	until: number;
	maxNotes: number;
	includeRenotes: boolean;
	/** LLM へ実際に送信する直前 (確認ダイアログなどの後) に呼ばれる */
	onSending?: () => void;
}

export interface TlDigestWindow {
	since: number;
	until: number;
}

/**
 * 不在期間の対象件数の確認状態
 * - counting: 確認中
 * - ready: 確認済み (truncated は走査上限に達して全期間を確認できなかったことを表す)
 * - error: 確認に失敗した (pending は保持したまま再試行できる)
 */
export type TlDigestPendingCount =
	| { status: 'idle' }
	| { status: 'counting' }
	| { status: 'ready'; count: number; truncated: boolean }
	| { status: 'error' };

export interface TlDigestError {
	message: string;
	isConfigError: boolean;
}

export interface TlDigestTimelineParams {
	limit: number;
	untilId?: string;
	untilDate?: number;
	withRenotes: boolean;
}
