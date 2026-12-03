/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { shouldHideNoteByTime } from './should-hide-note-by-time.js';

export type AnonymousUgcVisibility = 'all' | 'local' | 'none';

/**
 * サーバー設定上、匿名の訪問者に公開できるUGCが1件でもありうるかを返す。
 */
export function isAnyUgcVisibleToAnonymousVisitor(ugcVisibilityForVisitor: AnonymousUgcVisibility): boolean {
	return ugcVisibilityForVisitor !== 'none';
}

/**
 * サーバー設定上、匿名の訪問者に作者ホストのUGCを公開してよいかを返す。
 */
export function isUgcVisibleToAnonymousVisitor(ugcVisibilityForVisitor: AnonymousUgcVisibility, authorHost: string | null): boolean {
	if (ugcVisibilityForVisitor === 'none') return false;
	if (ugcVisibilityForVisitor === 'local' && authorHost != null) return false;
	return true;
}

/**
 * 匿名の訪問者に公開されうるノートのvisibilityかを返す。
 */
export function isAnonymousVisibleNoteVisibility(visibility: string): boolean {
	return visibility === 'public' || visibility === 'public_non_ltl' || visibility === 'home';
}

export type AnonymousStreamAuthorGateNote = {
	user: {
		requireSigninToViewContents?: boolean;
	};
	renote?: AnonymousStreamAuthorGateNote | null;
	reply?: AnonymousStreamAuthorGateNote | null;
};

/**
 * streaming 経路固有の作者ゲート。
 * 匿名配信では、本文だけでなく renote/reply 内側の作者がログイン必須化している場合も、
 * pack 層で内側だけを隠すのではなく外側ノートごと配信しない。既存チャンネル間で
 * 重複していたこの経路固有ルールをここに固定する。
 */
export function passesAnonymousStreamAuthorGate(note: AnonymousStreamAuthorGateNote): boolean {
	if (note.user.requireSigninToViewContents) return false;
	if (note.renote?.user.requireSigninToViewContents) return false;
	if (note.reply?.user.requireSigninToViewContents) return false;
	return true;
}

/**
 * 匿名の訪問者(未ログインのWeb/API、署名なしのActivityPub取得)に対して
 * ノートを公開してよいかどうかを判定する共有述語。
 *
 * 既存の各経路が個別に実装していた判定を共通化するためのもので、
 * 判定内容は NoteEntityService.shouldHideNote(meId = null) / FeedService のフィルタに揃えている。
 * QueryService.generateVisibilityQuery の匿名分岐はこの判定のSQL事前絞り込みとして扱い、
 * SQLで表現していない時限設定などの最終判定は後段のpack/endpoint側に委ねる。
 *
 * 署名済みのActivityPub取得やログイン済みユーザーには適用しないこと。
 */
export function isNoteVisibleToAnonymousVisitor(args: {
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
}): boolean {
	const { note, author, profile, ugcVisibilityForVisitor } = args;

	// サーバー設定によるUGCの公開範囲
	if (!isUgcVisibleToAnonymousVisitor(ugcVisibilityForVisitor, author.host)) return false;

	// 作者がコンテンツのログイン必須化を設定している
	if (author.requireSigninToViewContents) return false;

	// そもそも匿名に公開される可視性ではない
	if (!isAnonymousVisibleNoteVisibility(note.visibility)) return false;

	// ローカル限定ノートは匿名には公開しない
	// (NoteEntityService.shouldHideNote・FeedService と同じ扱い)
	if (note.localOnly) return false;

	// プロフィールが取得できない異常データではプライバシー設定を判定できないため非公開側に倒す
	if (profile == null) return false;

	// 作者の非ログイン向け非表示設定
	if ((note.visibility === 'public' || note.visibility === 'public_non_ltl') && profile.hidePublicNotes) return false;
	if (note.visibility === 'home' && profile.hideHomeNotes) return false;

	// 時限による非表示・公開範囲の縮小
	if (shouldHideNoteByTime(author.makeNotesHiddenBefore, note.createdAt)) return false;
	if ((note.visibility === 'public' || note.visibility === 'home') &&
		shouldHideNoteByTime(author.makeNotesFollowersOnlyBefore, note.createdAt)) {
		// followers 扱いに降格されるノートは匿名には公開しない。
		// DB表現では public_non_ltl は降格対象外だが、pack済み表現では
		// public に分解済みなので、packed note 側では呼び出し元の表現に従う
		return false;
	}

	return true;
}
