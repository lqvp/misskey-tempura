/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { toCanonicalNoteVisibility, type NoteVisibility } from '@/misc/note-visibility.js';

export type RenoteTargetVisibility = Exclude<NoteVisibility, 'specified'>;

export type NoteVisibilityRolePolicies = {
	canPublicNote: boolean;
	canPublicNonLtlNote: boolean;
	canHomeNote: boolean;
};

/** sensitiveWords と public/home 系 role policy が、作成時の初期 visibility に適用されるかどうか。 */
export function isVisibilityPolicyTarget(visibility: NoteVisibility, hasChannel: boolean): boolean {
	return !hasChannel && (visibility === 'public' || visibility === 'public_non_ltl' || visibility === 'home');
}

export type NoteVisibilityPolicyInput = {
	visibility: NoteVisibility;
	policies: NoteVisibilityRolePolicies;
	hasChannel: boolean;
	containsSensitiveWords: boolean;
	isSilencedRemoteUser: boolean;
	replyVisibility?: NoteVisibility | null;
	renoteVisibility?: RenoteTargetVisibility | null;
};

/**
 * NoteCreateService にあった visibility 降格ルールを、現在の visibility と制約だけから
 * 最終 visibility へ写像する pure function として集約したもの。
 *
 * この関数はリファクタ前の外部挙動を再現することを優先する。canonical な audience としては
 * `public_non_ltl` を `public` と同じ扱いにすべき箇所でも、既存挙動が `public` と
 * `public_non_ltl` を区別している場合はその結果をそのまま返す。
 */
export function resolveNoteVisibilityForCreate(input: NoteVisibilityPolicyInput): NoteVisibility {
	let visibility = input.visibility;
	const policies = input.policies;

	if (isVisibilityPolicyTarget(visibility, input.hasChannel)) {
		if (input.containsSensitiveWords) {
			visibility = policies.canHomeNote ? 'home' : 'followers';
		} else {
			// public_non_ltl は LTL に載らないだけで公開投稿なので、
			// パブリック投稿の禁止 (canPublicNote=false) はこちらにも効かせる。
			// 効かないと公開禁止のユーザーが GTL と連合へ投稿し続けられる
			if ((visibility === 'public' || visibility === 'public_non_ltl') && policies.canPublicNote === false) {
				visibility = policies.canHomeNote ? 'home' : 'followers';
			}

			if (visibility === 'home' && policies.canHomeNote === false) {
				visibility = 'followers';
			}
		}
	}

	if (visibility === 'public_non_ltl' && !input.hasChannel) {
		if (policies.canPublicNonLtlNote === false) {
			visibility = policies.canHomeNote ? 'home' : 'followers';
		}
	}

	if (visibility === 'public' && input.isSilencedRemoteUser) {
		visibility = 'home';
	}

	if (input.renoteVisibility) {
		switch (input.renoteVisibility) {
			case 'public':
			case 'public_non_ltl':
				break;
			case 'home':
				if (toCanonicalNoteVisibility(visibility) === 'public') {
					visibility = 'home';
				}
				break;
			case 'followers':
				// 既存挙動では public_non_ltl は followers へ降格しない。
				if (visibility === 'public' || visibility === 'home') {
					visibility = 'followers';
				}
				break;
		}
	}

	if (input.replyVisibility) {
		switch (input.replyVisibility) {
			case 'public':
			case 'public_non_ltl':
				break;
			case 'home':
				if (toCanonicalNoteVisibility(visibility) === 'public') {
					visibility = 'home';
				}
				break;
			case 'followers': {
				const canonicalVisibility = toCanonicalNoteVisibility(visibility);
				if (canonicalVisibility === 'public' || canonicalVisibility === 'home') {
					visibility = 'followers';
				}
				break;
			}
			case 'specified':
				if (visibility !== 'specified') {
					visibility = 'specified';
				}
				break;
		}
	}

	if (visibility === 'home' && !input.hasChannel && policies.canHomeNote === false) {
		visibility = 'followers';
	}

	return visibility;
}
