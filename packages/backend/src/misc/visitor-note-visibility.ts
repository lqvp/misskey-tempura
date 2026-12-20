/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { shouldHideNoteByTime } from './should-hide-note-by-time.js';

export const publicNoteVisibilities = ['public', 'public_non_ltl'] as const;
export const publicLikeNoteVisibilities = ['public', 'public_non_ltl', 'home'] as const;
export type PublicLikeNoteVisibility = (typeof publicLikeNoteVisibilities)[number];

export function isPublicLikeNoteVisibility(visibility: string): visibility is PublicLikeNoteVisibility {
	return (publicLikeNoteVisibilities as readonly string[]).includes(visibility);
}

export type AnonymousNoteVisibilityArgs = {
	note: {
		/** 'public' | 'public_non_ltl' | 'home' などの可視性 */
		visibility: string;
		localOnly: boolean;
		/** ノートの作成日時(IdService.parse(note.id).date など) */
		createdAt: Date;
	};
	author: {
		host: string | null;
		requireSigninToViewContents: boolean;
		makeNotesHiddenBefore: number | null;
		makeNotesFollowersOnlyBefore: number | null;
	};
	/** 取得できなかった場合は fail-closed で非公開にするため null を許容 */
	profile: {
		hidePublicNotes: boolean;
		hideHomeNotes: boolean;
		hideLocalOnlyNotes: boolean;
	} | null;
	ugcVisibilityForVisitor: 'all' | 'local' | 'none';
};

export type AnonymousNoteVisibilityDenyReason =
	| 'ugcVisibilityNone'
	| 'ugcVisibilityLocalRemoteAuthor'
	| 'requireSigninToViewContents'
	| 'visibility'
	| 'localOnly'
	| 'missingProfile'
	| 'hidePublicNotes'
	| 'hideHomeNotes'
	| 'hiddenBefore'
	| 'followersOnlyBefore';

export type AnonymousNoteVisibilityDecision =
	| { visible: true }
	| { visible: false; reason: AnonymousNoteVisibilityDenyReason };

/**
 * 匿名の訪問者(未ログインのWeb/API、署名なしのActivityPub取得)に対する
 * ノート公開判定を reason 付きで返す中央述語。
 *
 * 署名済みのActivityPub取得やログイン済みユーザーには適用しないこと。
 */
export function decideNoteVisibilityForAnonymousVisitor(args: AnonymousNoteVisibilityArgs): AnonymousNoteVisibilityDecision {
	const { note, author, profile, ugcVisibilityForVisitor } = args;

	// サーバー設定によるUGCの公開範囲
	if (ugcVisibilityForVisitor === 'none') return { visible: false, reason: 'ugcVisibilityNone' };
	if (ugcVisibilityForVisitor === 'local' && author.host != null) return { visible: false, reason: 'ugcVisibilityLocalRemoteAuthor' };

	// 作者がコンテンツのログイン必須化を設定している
	if (author.requireSigninToViewContents) return { visible: false, reason: 'requireSigninToViewContents' };

	// そもそも匿名に公開される可視性ではない
	if (!isPublicLikeNoteVisibility(note.visibility)) return { visible: false, reason: 'visibility' };

	// ローカル限定ノートは匿名には公開しない
	if (note.localOnly) return { visible: false, reason: 'localOnly' };

	// プロフィールが取得できない異常データではプライバシー設定を判定できないため非公開側に倒す
	if (profile == null) return { visible: false, reason: 'missingProfile' };

	// 作者の非ログイン向け非表示設定
	if ((publicNoteVisibilities as readonly string[]).includes(note.visibility) && profile.hidePublicNotes) {
		return { visible: false, reason: 'hidePublicNotes' };
	}
	if (note.visibility === 'home' && profile.hideHomeNotes) return { visible: false, reason: 'hideHomeNotes' };

	// 時限による非表示・公開範囲の縮小
	if (shouldHideNoteByTime(author.makeNotesHiddenBefore, note.createdAt)) {
		return { visible: false, reason: 'hiddenBefore' };
	}
	if (isPublicLikeNoteVisibility(note.visibility) && shouldHideNoteByTime(author.makeNotesFollowersOnlyBefore, note.createdAt)) {
		// followers 扱いに降格されるノートは匿名には公開しない。
		// public_non_ltl は pack では public に変換されてから降格判定を受けるため、
		// 生の公開範囲で判定するここでも同じ対象に含める
		return { visible: false, reason: 'followersOnlyBefore' };
	}

	return { visible: true };
}

/**
 * 匿名の訪問者に対してノートを公開してよいかどうかを判定する共有述語。
 * 判定内容は NoteEntityService.shouldHideNote(meId = null) /
 * QueryService.generateVisibilityQuery の匿名分岐 / FeedService のフィルタに揃えている。
 */
export function isNoteVisibleToAnonymousVisitor(args: AnonymousNoteVisibilityArgs): boolean {
	return decideNoteVisibilityForAnonymousVisitor(args).visible;
}

type PackedNoteWithAuthorPolicy = {
	user: {
		requireSigninToViewContents?: boolean;
	};
	renote?: PackedNoteWithAuthorPolicy | null;
	reply?: {
		user: {
			requireSigninToViewContents?: boolean;
		};
	} | null;
};

/**
 * streaming channel が従来個別に確認していた、ノート本体・直接のrenote・直接のreplyの
 * ログイン必須設定だけを確認する。再帰的なrenote chainまでは見ない (従来挙動の範囲)。
 */
export function noteOrDirectEmbeddedAuthorRequiresSignin(note: PackedNoteWithAuthorPolicy): boolean {
	return note.user.requireSigninToViewContents === true ||
		note.renote?.user.requireSigninToViewContents === true ||
		note.reply?.user.requireSigninToViewContents === true;
}
