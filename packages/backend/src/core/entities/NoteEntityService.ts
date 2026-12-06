/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { EntityNotFoundError, In } from 'typeorm';
import { ModuleRef } from '@nestjs/core';
import { DI } from '@/di-symbols.js';
import type { Packed } from '@/misc/json-schema.js';
import { awaitAll } from '@/misc/prelude/await-all.js';
import type { MiUser } from '@/models/User.js';
import type { MiNote } from '@/models/Note.js';
import type { MiUserProfile } from '@/models/UserProfile.js';
import type { UsersRepository, UserProfilesRepository, NotesRepository, FollowingsRepository, PollsRepository, PollVotesRepository, NoteReactionsRepository, ChannelsRepository, MiMeta } from '@/models/_.js';
import { bindThis } from '@/decorators.js';
import { DebounceLoader } from '@/misc/loader.js';
import { IdService } from '@/core/IdService.js';
import { shouldHideNoteByTime } from '@/misc/should-hide-note-by-time.js';
import { isQuotePacked, isRenotePacked } from '@/misc/is-renote.js';
import { isInstanceBlocked } from '@/misc/is-instance-muted.js';
import { normalizeDeliveryTargets } from '@/misc/delivery-targets.js';
import { ReactionsBufferingService } from '@/core/ReactionsBufferingService.js';
import { CacheService } from '@/core/CacheService.js';
import { RoleService } from '@/core/RoleService.js';
import type { OnModuleInit } from '@nestjs/common';
import type { CustomEmojiService } from '../CustomEmojiService.js';
import type { ReactionService } from '../ReactionService.js';
import type { NoteEmojiAliasService } from '../NoteEmojiAliasService.js';
import { NOTE_EMOJI_ALIAS_REGEXP } from '@/misc/note-emoji-alias.js';
import type { UserEntityService } from './UserEntityService.js';
import type { DriveFileEntityService } from './DriveFileEntityService.js';

// is-renote.tsとよしなにリンク
function isPureRenote(note: MiNote): note is MiNote & { renoteId: MiNote['id']; renote: MiNote } {
	return (
		note.renote != null &&
		note.reply == null &&
		note.text == null &&
		note.cw == null &&
		(note.fileIds == null || note.fileIds.length === 0) &&
		!note.hasPoll
	);
}

function getAppearNoteIds(notes: MiNote[]): Set<string> {
	const appearNoteIds = new Set<string>();
	for (const note of notes) {
		if (isPureRenote(note)) {
			appearNoteIds.add(note.renoteId);
		} else {
			appearNoteIds.add(note.id);
		}
	}
	return appearNoteIds;
}

async function nullIfEntityNotFound<T>(promise: Promise<T>): Promise<T | null> {
	try {
		return await promise;
	} catch (err) {
		if (err instanceof EntityNotFoundError) {
			return null;
		}
		throw err;
	}
}

@Injectable()
export class NoteEntityService implements OnModuleInit {
	private userEntityService: UserEntityService;
	private driveFileEntityService: DriveFileEntityService;
	private customEmojiService: CustomEmojiService;
	private reactionService: ReactionService;
	private noteEmojiAliasService: NoteEmojiAliasService;
	private reactionsBufferingService: ReactionsBufferingService;
	private idService: IdService;
	private cacheService: CacheService;
	private noteLoader = new DebounceLoader(this.findNoteOrFail);

	constructor(
		private moduleRef: ModuleRef,

		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,

		@Inject(DI.followingsRepository)
		private followingsRepository: FollowingsRepository,

		@Inject(DI.pollsRepository)
		private pollsRepository: PollsRepository,

		@Inject(DI.pollVotesRepository)
		private pollVotesRepository: PollVotesRepository,

		@Inject(DI.noteReactionsRepository)
		private noteReactionsRepository: NoteReactionsRepository,

		@Inject(DI.channelsRepository)
		private channelsRepository: ChannelsRepository,

		private roleService: RoleService,

		//private userEntityService: UserEntityService,
		//private driveFileEntityService: DriveFileEntityService,
		//private customEmojiService: CustomEmojiService,
		//private reactionService: ReactionService,
		//private reactionsBufferingService: ReactionsBufferingService,
		//private idService: IdService,
		//private cacheService: CacheService,
	) {
	}

	onModuleInit() {
		this.userEntityService = this.moduleRef.get('UserEntityService');
		this.driveFileEntityService = this.moduleRef.get('DriveFileEntityService');
		this.customEmojiService = this.moduleRef.get('CustomEmojiService');
		this.reactionService = this.moduleRef.get('ReactionService');
		this.noteEmojiAliasService = this.moduleRef.get('NoteEmojiAliasService');
		this.reactionsBufferingService = this.moduleRef.get('ReactionsBufferingService');
		this.idService = this.moduleRef.get('IdService');
		this.cacheService = this.moduleRef.get('CacheService');
	}

	/**
	 * ローカルノートの emojis について、リモート絵文字参照 (エイリアス) のURL辞書を返す。
	 * エイリアスを含まない場合は従来どおり undefined。
	 */
	@bindThis
	private async populateLocalNoteEmojis(emojiNames: string[]): Promise<Record<string, string> | undefined> {
		const aliases = await this.noteEmojiAliasService.populateAliases(emojiNames);
		return Object.keys(aliases).length > 0 ? aliases : undefined;
	}

	/**
	 * reactionEmojis を解決する。ローカルノートでは host なしのリアクションについて
	 * リモート絵文字参照 (エイリアス) も解決する。
	 */
	@bindThis
	private async populateReactionEmojis(reactionEmojiNames: string[], host: string | null, reactionStrings: string[]): Promise<Record<string, string>> {
		const populated = await this.customEmojiService.populateEmojis(reactionEmojiNames, host);
		if (host == null) {
			// tempura: 参照 (エイリアス) のリアクションは convertLegacyReactions で `:re_x@.:` に正規化
			// されるため、ローカル形式のキーからエイリアス名を復元して解決する。
			// ローカル絵文字のリアクションはフロントの customEmojisMap で解決されるためここでは扱わない。
			const aliasReactionNames = reactionStrings
				.map(x => x.replaceAll(':', '').replace(/@\.$/, ''))
				.filter(n => NOTE_EMOJI_ALIAS_REGEXP.test(n));
			Object.assign(populated, await this.noteEmojiAliasService.populateAliases(aliasReactionNames));
		}
		return populated;
	}

	@bindThis
	private treatVisibility(packedNote: Packed<'Note'>): Packed<'Note'>['visibility'] {
		if (packedNote.visibility === 'public' || packedNote.visibility === 'home') {
			const followersOnlyBefore = packedNote.user.makeNotesFollowersOnlyBefore;
			if (shouldHideNoteByTime(followersOnlyBefore, packedNote.createdAt)) {
				packedNote.visibility = 'followers';
			}
		}
		return packedNote.visibility;
	}

	@bindThis
	public async shouldHideNote(packedNote: Packed<'Note'>, meId: MiUser['id'] | null, isAdmin = false, profileHint?: MiUserProfile | null): Promise<boolean> {
		// If the user is root, always return true
		if (isAdmin) return false;

		if (meId === packedNote.userId) return false;
		// TODO: isVisibleForMe を使うようにしても良さそう(型違うけど)

		// ugcVisibilityForVisitor: 未ログインにサーバー設定で禁じられたUGCをpack時点で返さない
		// (notes/show.ts, users/show.ts と同じサーバーレベルゲート)
		if (meId == null) {
			if (this.meta.ugcVisibilityForVisitor === 'none') return true;
			if (this.meta.ugcVisibilityForVisitor === 'local' && packedNote.user.host != null) return true;
		}

		if (packedNote.user.requireSigninToViewContents && meId == null) {
			return true;
		}

		const hiddenBefore = packedNote.user.makeNotesHiddenBefore;
		if (shouldHideNoteByTime(hiddenBefore, packedNote.createdAt)) {
			return true;
		}

		// visibility が specified かつ自分が指定されていなかったら非表示
		if (packedNote.visibility === 'specified') {
			if (meId == null) {
				return true;
			} else {
				// 指定されているかどうか
				const specified = packedNote.visibleUserIds!.some(id => meId === id);

				if (!specified) {
					return true;
				}
			}
		}

		// 未ログインかつプロフィールで非表示設定されている場合は非表示
		if (!meId) {
			// プライバシー設定なので、キャッシュ (他プロセスでは最大 1 分古い) ではなく DB の最新値で判定する
			// (packMany から渡されるプロフィールもリクエストのたびに DB から一括取得した最新値)
			const profile = profileHint !== undefined
				? profileHint
				: await this.userProfilesRepository.findOneBy({ userId: packedNote.userId });
			// プロフィールが存在しない異常データではプライバシー設定を判定できないため、非表示側に倒す
			if (profile == null) return true;
			if (packedNote.visibility === 'public' && profile.hidePublicNotes) {
				return true;
			}
			if (packedNote.visibility === 'home' && profile.hideHomeNotes) {
				return true;
			}
			if (packedNote.localOnly && profile.hideLocalOnlyNotes) {
				return true;
			}
		}

		/// 連合なしで未ログインなら非表示
		if (packedNote.localOnly && !meId) {
			return true;
		}

		// visibility が followers かつ自分が投稿者のフォロワーでなかったら非表示
		if (packedNote.visibility === 'followers') {
			if (meId == null) {
				return true;
			} else if (packedNote.reply && (meId === packedNote.reply.userId)) {
				// 自分の投稿に対するリプライ
				return false;
			} else if (packedNote.mentions && packedNote.mentions.some(id => meId === id)) {
				// 自分へのメンション
				return false;
			} else {
				// フォロワーかどうか
				const followings = await this.cacheService.userFollowingsCache.fetch(meId);
				if (!Object.hasOwn(followings, packedNote.userId)) {
					return true;
				}
			}
		}

		return false;
	}

	@bindThis
	public hideNote(packedNote: Packed<'Note'>): void {
		packedNote.visibleUserIds = undefined;
		packedNote.fileIds = [];
		packedNote.files = [];
		packedNote.text = null;
		packedNote.poll = undefined;
		packedNote.cw = null;
		packedNote.isHidden = true;
		// TODO: hiddenReason みたいなのを提供しても良さそう
	}

	@bindThis
	private async populatePoll(note: Pick<MiNote, 'id'>, meId: MiUser['id'] | null) {
		const poll = await this.pollsRepository.findOneByOrFail({ noteId: note.id });
		const choices = poll.choices.map(c => ({
			text: c,
			votes: poll.votes[poll.choices.indexOf(c)],
			isVoted: false,
		}));

		if (meId) {
			if (poll.multiple) {
				const votes = await this.pollVotesRepository.findBy({
					userId: meId,
					noteId: note.id,
				});

				const myChoices = votes.map(v => v.choice);
				for (const myChoice of myChoices) {
					choices[myChoice].isVoted = true;
				}
			} else {
				const vote = await this.pollVotesRepository.findOneBy({
					userId: meId,
					noteId: note.id,
				});

				if (vote) {
					choices[vote.choice].isVoted = true;
				}
			}
		}

		return {
			multiple: poll.multiple,
			expiresAt: poll.expiresAt?.toISOString() ?? null,
			choices,
		};
	}

	@bindThis
	public async withMyPollVotes(note: Packed<'Note'>, meId: MiUser['id'] | null): Promise<Packed<'Note'>> {
		const [poll, renote, reply] = await Promise.all([
			note.poll ? this.populatePoll(note, meId) : note.poll,
			note.renote ? this.withMyPollVotes(note.renote, meId) : note.renote,
			note.reply ? this.withMyPollVotes(note.reply, meId) : note.reply,
		]);

		if (poll === note.poll && renote === note.renote && reply === note.reply) return note;

		return { ...note, poll, renote, reply };
	}

	@bindThis
	public async populateMyReactions(note: { id: MiNote['id']; reactions: MiNote['reactions']; reactionAndUserPairCache?: MiNote['reactionAndUserPairCache']; }, meId: MiUser['id'], _hint_?: {
		myReactions?: Map<MiNote['id'], string[]>;
	}): Promise<string[] | undefined> {
		const normalizeReactions = (reactions: string[]) => {
			const normalized = reactions.map(reaction => this.reactionService.convertLegacyReaction(reaction));
			return normalized.length > 0 ? [...new Set(normalized)] : undefined;
		};

		if (_hint_?.myReactions) {
			return normalizeReactions(_hint_.myReactions.get(note.id) ?? []);
		}

		const reactionsCount = Object.values(note.reactions).reduce((a, b) => a + b, 0);
		if (reactionsCount === 0) return undefined;
		if (note.reactionAndUserPairCache && reactionsCount <= note.reactionAndUserPairCache.length) {
			const reactions = note.reactionAndUserPairCache
				.map(pair => pair.split('/') as [string, string])
				.filter(([userId]) => userId === meId)
				.map(([, reaction]) => reaction);
			return normalizeReactions(reactions);
		}

		// パフォーマンスのためノートが作成されてから2秒以上経っていない場合はリアクションを取得しない
		if (this.idService.parse(note.id).date.getTime() + 2000 > Date.now()) {
			return undefined;
		}

		const reactions = await this.noteReactionsRepository.find({
			where: {
				userId: meId,
				noteId: note.id,
			},
			order: {
				id: 'ASC',
			},
		});

		return normalizeReactions(reactions.map(reaction => reaction.reaction));
	}

	@bindThis
	public async populateMyReaction(note: { id: MiNote['id']; reactions: MiNote['reactions']; reactionAndUserPairCache?: MiNote['reactionAndUserPairCache']; }, meId: MiUser['id'], _hint_?: {
		myReactions?: Map<MiNote['id'], string[]>;
	}): Promise<string | undefined> {
		const reactions = await this.populateMyReactions(note, meId, _hint_);
		return reactions?.at(-1);
	}

	@bindThis
	public async withMyRenoteReaction(note: Packed<'Note'>, meId: MiUser['id'] | null): Promise<Packed<'Note'>> {
		if (meId == null) return note;
		if (!isRenotePacked(note) || isQuotePacked(note)) return note;
		if (note.renote == null || Object.keys(note.renote.reactions).length === 0) return note;

		const myReactions = await this.populateMyReactions(note.renote, meId);

		return {
			...note,
			renote: {
				...note.renote,
				myReaction: myReactions?.at(-1),
				myReactions,
			},
		};
	}

	@bindThis
	public async isVisibleForMe(note: MiNote, meId: MiUser['id'] | null, isAdmin = false): Promise<boolean> {
		// If the user is root, always return true
		if (isAdmin) return true;
		// This code must always be synchronized with the checks in QueryService.generateVisibilityQuery.
		// visibility が specified かつ自分が指定されていなかったら非表示
		if (note.visibility === 'specified') {
			if (meId == null) {
				return false;
			} else if (meId === note.userId) {
				return true;
			} else {
				// 指定されているかどうか
				return note.visibleUserIds.some(id => meId === id);
			}
		}

		// 連合なし、かつ 未ログインなら非表示
		if (note.localOnly && !meId) {
			return false;
		}

		// visibility が followers かつ自分が投稿者のフォロワーでなかったら非表示
		if (note.visibility === 'followers') {
			if (meId == null) {
				return false;
			} else if (meId === note.userId) {
				return true;
			} else if (note.replyUserId && (meId === note.replyUserId)) {
				// 自分の投稿に対するリプライ
				return true;
			} else if (note.mentions && note.mentions.some(id => meId === id)) {
				// 自分へのメンション
				return true;
			} else {
				// フォロワーかどうか
				const [following, user] = await Promise.all([
					this.followingsRepository.count({
						where: {
							followeeId: note.userId,
							followerId: meId,
						},
						take: 1,
					}),
					this.usersRepository.findOneByOrFail({ id: meId }),
				]);

				/* If we know the following, everyhting is fine.

				But if we do not know the following, it might be that both the
				author of the note and the author of the like are remote users,
				in which case we can never know the following. Instead we have
				to assume that the users are following each other.
				*/
				return following > 0 || (note.userHost != null && user.host != null);
			}
		}

		return true;
	}

	@bindThis
	public async packAttachedFiles(fileIds: MiNote['fileIds'], packedFiles: Map<MiNote['fileIds'][number], Packed<'DriveFile'> | null>): Promise<Packed<'DriveFile'>[]> {
		const missingIds = [];
		for (const id of fileIds) {
			if (!packedFiles.has(id)) missingIds.push(id);
		}
		if (missingIds.length) {
			const additionalMap = await this.driveFileEntityService.packManyByIdsMap(missingIds);
			for (const [k, v] of additionalMap) {
				packedFiles.set(k, v);
			}
		}
		return fileIds.map(id => packedFiles.get(id)).filter(x => x != null);
	}

	@bindThis
	public async pack(
		src: MiNote['id'] | MiNote,
		me?: { id: MiUser['id'] } | null | undefined,
		options?: {
			detail?: boolean;
			skipHide?: boolean;
			withReactionAndUserPairCache?: boolean;
			_hint_?: {
				bufferedReactions?: Map<MiNote['id'], { deltas: Record<string, number>; pairs: ([MiUser['id'], string])[] }> | null;
				myReactions?: Map<MiNote['id'], string[]>;
				packedFiles?: Map<MiNote['fileIds'][number], Packed<'DriveFile'> | null>;
				packedUsers?: Map<MiUser['id'], Packed<'UserLite'>>;
				/** 閲覧者が管理者かどうか。packMany や返信・リノート先の pack で判定済みの値を引き回す (内部用) */
				isAdmin?: boolean;
				/** 未ログイン時の shouldHideNote 用に packMany が DB から一括取得したプロフィール (内部用) */
				userProfiles?: Map<MiUser['id'], MiUserProfile | null>;
			};
		},
	): Promise<Packed<'Note'>> {
		const opts = Object.assign({
			detail: true,
			skipHide: false,
			withReactionAndUserPairCache: false,
		}, options);

		const meId = me ? me.id : null;
		// packMany や返信・リノート先の pack では判定済みの値が渡されるので、ノートごとにロールを評価し直さない
		const isAdmin = opts._hint_?.isAdmin ?? (meId ? await this.roleService.isAdministrator({ id: meId }) : false);
		const note = typeof src === 'object' ? src : await this.noteLoader.load(src);
		const host = note.userHost;

		const bufferedReactions = opts._hint_?.bufferedReactions != null
			? (opts._hint_.bufferedReactions.get(note.id) ?? { deltas: {}, pairs: [] })
			: this.meta.enableReactionsBuffering
				? await this.reactionsBufferingService.get(note.id)
				: { deltas: {}, pairs: [] };
		const reactions = this.reactionService.convertLegacyReactions(this.reactionsBufferingService.mergeReactions(note.reactions, bufferedReactions.deltas ?? {}));

		const reactionAndUserPairCache = note.reactionAndUserPairCache.concat(bufferedReactions.pairs.map(x => x.join('/')));

		let text = note.text;

		if (note.name && (note.url ?? note.uri)) {
			text = `【${note.name}】\n${(note.text ?? '').trim()}\n\n${note.url ?? note.uri}`;
		}

		const channel = note.channelId
			? note.channel
				? note.channel
				: await this.channelsRepository.findOneBy({ id: note.channelId })
			: null;

		const reactionEmojiNames = Object.keys(reactions)
			.filter(x => x.startsWith(':') && x.includes('@') && !x.includes('@.')) // リモートカスタム絵文字のみ
			.map(x => this.reactionService.decodeReaction(x).reaction.replaceAll(':', ''));
		const packedFiles = options?._hint_?.packedFiles;
		const packedUsers = options?._hint_?.packedUsers;
		const myReactions = meId && opts.detail && Object.keys(reactions).length > 0
			? this.populateMyReactions({
				id: note.id,
				reactions: reactions,
				reactionAndUserPairCache: reactionAndUserPairCache,
			}, meId, options?._hint_)
			: null;

		const packed: Packed<'Note'> = await awaitAll({
			id: note.id,
			createdAt: this.idService.parse(note.id).date.toISOString(),
			userId: note.userId,
			user: packedUsers?.get(note.userId) ?? this.userEntityService.pack(note.user ?? note.userId, me),
			text: text,
			cw: note.cw,
			visibility: note.visibility !== 'public_non_ltl' ? note.visibility : 'public',
			localOnly: note.localOnly,
			reactionAcceptance: note.reactionAcceptance,
			visibleUserIds: note.visibility === 'specified' ? note.visibleUserIds : undefined,
			renoteCount: note.renoteCount,
			repliesCount: note.repliesCount,
			reactionCount: Object.values(reactions).reduce((a, b) => a + b, 0),
			reactions: reactions,
			reactionEmojis: this.populateReactionEmojis(reactionEmojiNames, host, Object.keys(reactions)),
			reactionAndUserPairCache: opts.withReactionAndUserPairCache ? reactionAndUserPairCache : undefined,
			emojis: host != null ? this.customEmojiService.populateEmojis(note.emojis, host) : this.populateLocalNoteEmojis(note.emojis),
			tags: note.tags.length > 0 ? note.tags : undefined,
			fileIds: note.fileIds,
			files: packedFiles != null ? this.packAttachedFiles(note.fileIds, packedFiles) : this.driveFileEntityService.packManyByIds(note.fileIds),
			replyId: note.replyId,
			renoteId: note.renoteId,
			channelId: note.channelId ?? undefined,
			channel: channel ? {
				id: channel.id,
				name: channel.name,
				color: channel.color,
				isSensitive: channel.isSensitive,
				allowRenoteToExternal: channel.allowRenoteToExternal,
				userId: channel.userId,
			} : undefined,
			mentions: note.mentions.length > 0 ? note.mentions : undefined,
			hasPoll: note.hasPoll || undefined,
			deliveryTargets: normalizeDeliveryTargets(note.deliveryTargets) ?? undefined,
			uri: note.uri ?? undefined,
			url: note.url ?? undefined,
			dontShowOnLtl: note.visibility === 'public_non_ltl',

			...(opts.detail ? {
				clippedCount: note.clippedCount,

				// そもそもJOINしていない場合はundefined、JOINしたけど存在していなかった場合はnullで区別される
				reply: (note.replyId && note.reply === null) ? null : note.replyId ? nullIfEntityNotFound(this.pack(note.reply ?? note.replyId, me, {
					detail: false,
					skipHide: opts.skipHide,
					withReactionAndUserPairCache: opts.withReactionAndUserPairCache,
					_hint_: { ...options?._hint_, isAdmin },
				})) : undefined,

				// そもそもJOINしていない場合はundefined、JOINしたけど存在していなかった場合はnullで区別される
				renote: (note.renoteId && note.renote === null) ? null : note.renoteId ? nullIfEntityNotFound(this.pack(note.renote ?? note.renoteId, me, {
					detail: true,
					skipHide: opts.skipHide,
					withReactionAndUserPairCache: opts.withReactionAndUserPairCache,
					_hint_: { ...options?._hint_, isAdmin },
				})) : undefined,

				poll: note.hasPoll ? this.populatePoll(note, meId) : undefined,
				deleteAt: note.deleteAt?.toISOString() ?? undefined,

				...(myReactions ? {
					myReaction: myReactions.then(reactions => reactions?.at(-1)),
					myReactions,
				} : {}),
			} : {}),
		});

		this.treatVisibility(packed);

		const hintedProfile = opts._hint_?.userProfiles?.has(packed.userId)
			? opts._hint_.userProfiles.get(packed.userId) ?? null
			: undefined;
		if (!opts.skipHide && (await this.shouldHideNote(packed, meId, isAdmin, hintedProfile))) {
			this.hideNote(packed);
		}

		// deliveryTargets/deleteAt は配送ポリシーの内部情報なので、匿名および隠匿対象のノートには
		// どの経路でも開示しない(従来 notes/show と notes/renotes のみで行っていたものを全経路に統一)
		if (meId == null || packed.isHidden) {
			packed.deleteAt = undefined;
			packed.deliveryTargets = undefined;
		}

		return packed;
	}

	@bindThis
	public async packMany(
		notes: MiNote[],
		me?: { id: MiUser['id'] } | null | undefined,
		options?: {
			detail?: boolean;
			skipHide?: boolean;
		},
	) {
		if (notes.length === 0) return [];

		const bufferedReactions = this.meta.enableReactionsBuffering ? await this.reactionsBufferingService.getMany([...getAppearNoteIds(notes)]) : null;

		const meId = me ? me.id : null;
		const isAdmin = meId ? await this.roleService.isAdministrator({ id: meId }) : false;
		const myReactionsMap = new Map<MiNote['id'], string[]>();
		if (meId) {
			const idsNeedFetchMyReaction = new Set<MiNote['id']>();

			// パフォーマンスのためノートが作成されてから2秒以上経っていない場合はリアクションを取得しない
			const oldId = this.idService.gen(Date.now() - 2000);

			for (const note of notes) {
				const targetNote = isPureRenote(note) ? note.renote : note;
				const targetBufferedReactions = bufferedReactions?.get(targetNote.id);
				const reactionsCount = Object.values(this.reactionsBufferingService.mergeReactions(targetNote.reactions, targetBufferedReactions?.deltas ?? {})).reduce((a, b) => a + b, 0);

				if (!isPureRenote(note) && note.id >= oldId) {
					myReactionsMap.set(targetNote.id, []);
					continue;
				}

				if (reactionsCount === 0) {
					myReactionsMap.set(targetNote.id, []);
				} else if (reactionsCount <= targetNote.reactionAndUserPairCache.length + (targetBufferedReactions?.pairs.length ?? 0)) {
					const pairs = targetNote.reactionAndUserPairCache
						.concat((targetBufferedReactions?.pairs ?? []).map(pair => pair.join('/')))
						.map(pair => pair.split('/') as [string, string])
						.filter(([userId]) => userId === meId)
						.map(([, reaction]) => reaction);
					myReactionsMap.set(targetNote.id, pairs);
				} else {
					idsNeedFetchMyReaction.add(targetNote.id);
				}
			}

			const myReactions = idsNeedFetchMyReaction.size > 0 ? await this.noteReactionsRepository.find({
				where: {
					userId: meId,
					noteId: In(Array.from(idsNeedFetchMyReaction)),
				},
				order: {
					id: 'ASC',
				},
			}) : [];

			const myReactionsByNoteId = new Map<MiNote['id'], string[]>();
			for (const reaction of myReactions) {
				const reactions = myReactionsByNoteId.get(reaction.noteId) ?? [];
				reactions.push(reaction.reaction);
				myReactionsByNoteId.set(reaction.noteId, reactions);
			}

			for (const id of idsNeedFetchMyReaction) {
				myReactionsMap.set(id, myReactionsByNoteId.get(id) ?? []);
			}
		}

		await this.customEmojiService.prefetchEmojis(this.aggregateNoteEmojis(notes));
		// TODO: 本当は renote とか reply がないのに renoteId とか replyId があったらここで解決しておく
		const fileIds = notes.map(n => [n.fileIds, n.renote?.fileIds, n.reply?.fileIds]).flat(2).filter(x => x != null);
		const packedFiles = fileIds.length > 0 ? await this.driveFileEntityService.packManyByIdsMap(fileIds) : new Map();
		const users = [
			...notes.map(({ user, userId }) => user ?? userId),
			...notes.map(({ replyUserId }) => replyUserId).filter(x => x != null),
			...notes.map(({ renoteUserId }) => renoteUserId).filter(x => x != null),
		];
		const packedUsers = await this.userEntityService.packMany(users, me)
			.then(users => new Map(users.map(u => [u.id, u])));

		// 未ログイン時は shouldHideNote がノートごとに userProfiles を引いてしまう (N+1) ため、
		// まとめて DB から取得して渡す。リクエストのたびに最新値を取る点は従来と同じ。
		let userProfiles: Map<MiUser['id'], MiUserProfile | null> | undefined;
		if (meId == null) {
			const authorIds = [...new Set(notes.map(n => n.userId))];
			const profiles = await this.userProfilesRepository.findBy({ userId: In(authorIds) });
			userProfiles = new Map(authorIds.map(id => [id, profiles.find(profile => profile.userId === id) ?? null]));
		}

		const packedNotes = await Promise.all(notes.map(n => this.pack(n, me, {
			...options,
			_hint_: {
				bufferedReactions,
				myReactions: myReactionsMap,
				packedFiles,
				packedUsers,
				isAdmin,
				userProfiles,
			},
		})));

		if (meId == null) return packedNotes;

		const profile = await this.cacheService.userProfileCache.fetch(meId);
		const blockedInstances = new Set(profile.blockedInstances ?? []);
		if (blockedInstances.size === 0) return packedNotes;

		return packedNotes.filter(note => !isInstanceBlocked(note, blockedInstances));
	}

	@bindThis
	public aggregateNoteEmojis(notes: MiNote[]) {
		let emojis: { name: string | null; host: string | null; }[] = [];
		for (const note of notes) {
			emojis = emojis.concat(note.emojis
				.map(e => this.customEmojiService.parseEmojiStr(e, note.userHost)));
			if (note.renote) {
				emojis = emojis.concat(note.renote.emojis
					.map(e => this.customEmojiService.parseEmojiStr(e, note.renote!.userHost)));
				if (note.renote.user) {
					emojis = emojis.concat(note.renote.user.emojis
						.map(e => this.customEmojiService.parseEmojiStr(e, note.renote!.userHost)));
				}
			}
			const customReactions = Object.keys(note.reactions).map(x => this.reactionService.decodeReaction(x)).filter(x => x.name != null) as typeof emojis;
			emojis = emojis.concat(customReactions);
			if (note.user) {
				emojis = emojis.concat(note.user.emojis
					.map(e => this.customEmojiService.parseEmojiStr(e, note.userHost)));
			}
		}
		return emojis.filter(x => x.name != null && x.host != null) as { name: string; host: string; }[];
	}

	@bindThis
	private findNoteOrFail(id: string): Promise<MiNote> {
		return this.notesRepository.findOneOrFail({
			where: { id },
			relations: {
				user: true,
				renote: true,
				reply: true,
			},
		});
	}

	@bindThis
	public async fetchDiffs(noteIds: MiNote['id'][], meId: MiUser['id'] | null = null) {
		if (noteIds.length === 0) return [];
		// サーバーの visitor ポリシー(ugcVisibilityForVisitor)と閲覧自体を制限する
		// ユーザー設定(requireSigninToViewContents)は従来どおり除外する。
		// プレースホルダ化されるノート(pack 層で isHidden になるもの)は、プレースホルダが
		// id・作者・件数・日時を残すのと同じく、この部分形状でもエントリ(件数)を返す(#617 item 9)。
		if (meId == null && this.meta.ugcVisibilityForVisitor === 'none') return [];

		// pack() と同じ判定で管理者はプライバシーゲートを免除する (shouldHideNote 準拠)
		const isAdmin = meId != null ? await this.roleService.isAdministrator({ id: meId }) : false;

		const fetched = await this.notesRepository.find({
			where: {
				id: In(noteIds),
			},
			select: {
				id: true,
				userId: true,
				userHost: true,
				visibility: true,
				visibleUserIds: true,
				mentions: true,
				replyUserId: true,
				localOnly: true,
				reactions: true,
				reactionAndUserPairCache: true,
			},
		});

		const notes: MiNote[] = [];
		for (const rawNote of fetched) {
			if (meId == null && this.meta.ugcVisibilityForVisitor === 'local' && rawNote.userHost != null) continue;
			let note = rawNote;
			const createdAt = this.idService.parse(rawNote.id).date.toISOString();
			const author = await this.cacheService.findUserById(rawNote.userId);
			if (meId == null && author.requireSigninToViewContents) continue;
			// 時限でフォロワー限定になるノートの公開範囲ダウングレードは
			// pack() の treatVisibility と同じく適用する(作者と管理者は shouldHideNote 準拠で免除)
			if (!isAdmin && !(meId != null && meId === rawNote.userId) &&
				(rawNote.visibility === 'public' || rawNote.visibility === 'home') &&
				shouldHideNoteByTime(author.makeNotesFollowersOnlyBefore, createdAt)) {
				note = { ...rawNote, visibility: 'followers' as const };
			}
			if (await this.isVisibleForMe(note, meId)) {
				notes.push(note);
			}
		}

		const bufferedReactionsMap = this.meta.enableReactionsBuffering ? await this.reactionsBufferingService.getMany(noteIds) : null;

		const packings = notes.map(note => {
			const bufferedReactions = bufferedReactionsMap?.get(note.id);
			//const reactionAndUserPairCache = note.reactionAndUserPairCache.concat(bufferedReactions.pairs.map(x => x.join('/')));

			const reactions = this.reactionService.convertLegacyReactions(this.reactionsBufferingService.mergeReactions(note.reactions, bufferedReactions?.deltas ?? {}));

			const reactionEmojiNames = Object.keys(reactions)
				.filter(x => x.startsWith(':') && x.includes('@') && !x.includes('@.')) // リモートカスタム絵文字のみ
				.map(x => this.reactionService.decodeReaction(x).reaction.replaceAll(':', ''));

			return this.customEmojiService.populateEmojis(reactionEmojiNames, note.userHost).then(async reactionEmojis => {
				if (note.userHost == null) {
					// tempura: 参照 (エイリアス) のリアクションも解決する (正規化後のキー `:re_x@.:` から復元)
					const aliasReactionNames = Object.keys(reactions)
						.map(x => x.replaceAll(':', '').replace(/@\.$/, ''))
						.filter(n => NOTE_EMOJI_ALIAS_REGEXP.test(n));
					Object.assign(reactionEmojis, await this.noteEmojiAliasService.populateAliases(aliasReactionNames));
				}
				return {
					id: note.id,
					reactions,
					reactionEmojis,
				};
			});
		});

		return await Promise.all(packings);
	}
}
