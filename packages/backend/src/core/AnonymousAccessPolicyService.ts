/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { Brackets, SelectQueryBuilder } from 'typeorm';
import { DI } from '@/di-symbols.js';
import { IdService } from '@/core/IdService.js';
import { isAnyUgcVisibleToAnonymousVisitor, isNoteVisibleToAnonymousVisitor, isUgcVisibleToAnonymousVisitor, type AnonymousUgcVisibility } from '@/misc/visitor-note-visibility.js';
import type { Packed } from '@/misc/json-schema.js';
import type { MiNote } from '@/models/Note.js';
import type { MiUser } from '@/models/User.js';
import type { MiUserProfile } from '@/models/UserProfile.js';
import type { MiMeta, UserProfilesRepository, UsersRepository } from '@/models/_.js';
import { bindThis } from '@/decorators.js';

type DirectNoteAccessRestriction = 'user' | 'server' | null;

/**
 * 匿名アクセス可否判定の単一 policy 層。
 *
 * 経路ごとに必要な入力形状(DB行・packed note・SQL)は異なるが、判定の意味論は
 * misc/visitor-note-visibility の共有述語に集約し、このサービスが入力変換と
 * 経路別の適用方法だけを担う。外部挙動を変えない段階移行のため、SQL は従来の
 * 事前絞り込み相当を維持し、最終判定は pack/endpoint 側の共有述語に委ねる。
 */
@Injectable()
export class AnonymousAccessPolicyService {
	constructor(
		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		private idService: IdService,
	) {
	}

	/** サーバー設定上、匿名に作者ホストのUGCを公開してよいか。 */
	@bindThis
	public isServerUgcVisibleToAnonymous(authorHost: string | null): boolean {
		return isUgcVisibleToAnonymousVisitor(this.meta.ugcVisibilityForVisitor, authorHost);
	}

	/** サーバー設定上、匿名に公開できるUGCが1件でもありうるか。 */
	@bindThis
	public allowsAnyUgcForAnonymous(): boolean {
		return isAnyUgcVisibleToAnonymousVisitor(this.meta.ugcVisibilityForVisitor);
	}

	/** Meilisearch 側で remote 投稿の事前除外が必要か。 */
	@bindThis
	public requiresLocalUgcPrefilterForAnonymous(): boolean {
		return this.meta.ugcVisibilityForVisitor === 'local';
	}

	/**
	 * notes/show が使う直接参照の拒否分類。
	 * 既存挙動に合わせ、作者のログイン必須化をサーバー設定より先に判定する。
	 */
	@bindThis
	public getDirectNoteAccessRestrictionForAnonymous(note: Pick<MiNote, 'userHost'>, author: Pick<MiUser, 'requireSigninToViewContents'>): DirectNoteAccessRestriction {
		if (author.requireSigninToViewContents) return 'user';
		if (!this.isServerUgcVisibleToAnonymous(note.userHost)) return 'server';
		return null;
	}

	/** DB行のノートについて、匿名へ公開してよいかを共通述語で判定する。 */
	@bindThis
	public isNoteVisibleToAnonymous(
		note: Pick<MiNote, 'id' | 'visibility' | 'localOnly'>,
		author: Pick<MiUser, 'host' | 'requireSigninToViewContents' | 'makeNotesHiddenBefore' | 'makeNotesFollowersOnlyBefore'>,
		profile: Pick<MiUserProfile, 'hidePublicNotes' | 'hideHomeNotes' | 'hideLocalOnlyNotes'> | null,
		options: { ugcVisibilityForVisitor?: AnonymousUgcVisibility } = {},
	): boolean {
		return isNoteVisibleToAnonymousVisitor({
			note: {
				visibility: note.visibility,
				localOnly: note.localOnly,
				createdAt: this.idService.parse(note.id).date,
			},
			author,
			profile,
			ugcVisibilityForVisitor: options.ugcVisibilityForVisitor ?? this.meta.ugcVisibilityForVisitor,
		});
	}

	/** author/profile の取得を伴う DB行ノート向けの判定 adapter。 */
	@bindThis
	public async isStoredNoteVisibleToAnonymous(
		note: Pick<MiNote, 'id' | 'userId' | 'visibility' | 'localOnly'> & { user?: MiUser | null },
		hints: {
			author?: MiUser | null;
			profile?: MiUserProfile | null;
		} = {},
	): Promise<boolean> {
		const author = hints.author !== undefined
			? hints.author
			: note.user ?? await this.usersRepository.findOneBy({ id: note.userId });
		if (author == null) return false;

		const profile = hints.profile !== undefined
			? hints.profile
			: await this.userProfilesRepository.findOneBy({ userId: note.userId });

		return this.isNoteVisibleToAnonymous(note, author, profile);
	}

	/** pack済みノートについて、匿名へ公開してよいかを共通述語で判定する。
	 * pack 表現では public_non_ltl が public + dontShowOnLtl に分解済みで、
	 * 既存の treatVisibility もその表現を見て判定するため、ここでは DB 表現へ復元しない。
	 */
	@bindThis
	public isPackedNoteVisibleToAnonymous(
		packedNote: Packed<'Note'>,
		profile: Pick<MiUserProfile, 'hidePublicNotes' | 'hideHomeNotes' | 'hideLocalOnlyNotes'> | null,
	): boolean {
		return isNoteVisibleToAnonymousVisitor({
			note: {
				visibility: packedNote.visibility,
				localOnly: packedNote.localOnly === true,
				createdAt: new Date(packedNote.createdAt),
			},
			author: {
				host: packedNote.user.host,
				requireSigninToViewContents: packedNote.user.requireSigninToViewContents === true,
				makeNotesHiddenBefore: packedNote.user.makeNotesHiddenBefore ?? null,
				makeNotesFollowersOnlyBefore: packedNote.user.makeNotesFollowersOnlyBefore ?? null,
			},
			profile,
			ugcVisibilityForVisitor: this.meta.ugcVisibilityForVisitor,
		});
	}

	/** SQL のサーバー級UGCゲート。従来の QueryService.generateUgcVisibilityQueryForVisitor と同じ条件。 */
	@bindThis
	public applyUgcVisibilityQueryForAnonymous(q: SelectQueryBuilder<any>): void {
		if (this.meta.ugcVisibilityForVisitor === 'none') {
			q.andWhere('1=0');
		} else if (this.meta.ugcVisibilityForVisitor === 'local') {
			q.andWhere(`${q.alias}.userHost IS NULL`);
		}
	}

	/**
	 * SQL で適用できる匿名向けvisibility事前絞り込み。
	 * 従来の QueryService.generateVisibilityQuery(me = null) と同じ条件を保つ。
	 * 時限設定や requireSigninToViewContents など SQL では従来扱っていない条件は、
	 * 後段の pack/endpoint 判定が担う (外部挙動を変えないため)。
	 */
	@bindThis
	public applyVisibilityQueryForAnonymous(q: SelectQueryBuilder<any>): void {
		this.applyUgcVisibilityQueryForAnonymous(q);

		const profileSubQuery = this.userProfilesRepository.createQueryBuilder('profile')
			.select('1')
			.where('profile.userId = note.userId')
			.andWhere(new Brackets(qb => {
				qb
					.where('(note.visibility = \'public\' AND profile.hidePublicNotes = TRUE)')
					.orWhere('(note.visibility = \'public_non_ltl\' AND profile.hidePublicNotes = TRUE)')
					.orWhere('(note.visibility = \'home\' AND profile.hideHomeNotes = TRUE)')
					.orWhere('(note.localOnly = TRUE AND profile.hideLocalOnlyNotes = TRUE)');
			}));

		q.andWhere(new Brackets(qb => {
			qb
				.where(new Brackets(qb2 => {
					qb2
						.where('note.visibility = \'public\'')
						.orWhere('note.visibility = \'public_non_ltl\'')
						.orWhere('note.visibility = \'home\'');
				}))
				.andWhere(`NOT EXISTS (${profileSubQuery.getQuery()})`);
		}));
	}
}
