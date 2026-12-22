/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * コンテンツ公開判定を行う主体。未ログインのWeb/APIアクセスと、
 * 署名検証できなかったActivityPub取得を混同しないために使う。
 */
export type ViewerContext =
	| { kind: 'anonymousWeb' }
	| { kind: 'localUser'; userId: string }
	| { kind: 'verifiedRemoteAp'; actorUri?: string }
	| { kind: 'unsignedRemoteAp' }
	| { kind: 'system' };

export const anonymousWebViewer: ViewerContext = { kind: 'anonymousWeb' };
export const verifiedRemoteApViewer: ViewerContext = { kind: 'verifiedRemoteAp' };
export const unsignedRemoteApViewer: ViewerContext = { kind: 'unsignedRemoteAp' };
export const systemViewer: ViewerContext = { kind: 'system' };

export function viewerContextForLocalUser(user: { id: string } | null | undefined): ViewerContext {
	return user == null ? anonymousWebViewer : { kind: 'localUser', userId: user.id };
}

export function isPrivilegedViewer(viewer: ViewerContext): boolean {
	return viewer.kind === 'localUser' || viewer.kind === 'verifiedRemoteAp' || viewer.kind === 'system';
}
