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
import { isNoteVisibleToAnonymousVisitor } from '@/misc/visitor-note-visibility.js';
import { ReactionsBufferingService } from '@/core/ReactionsBufferingService.js';
import { CacheService } from '@/core/CacheService.js';
import { RoleService } from '@/core/RoleService.js';
import type { OnModuleInit } from '@nestjs/common';
import type { CustomEmojiService } from '../CustomEmojiService.js';
import type { ReactionService } from '../ReactionService.js';
import type { UserEntityService } from './UserEntityService.js';
import type { DriveFileEntityService } from './DriveFileEntityService.js';

/**
 * renote 先を detail: true で pack する深さの上限
 * (リノート → そのリノート先の引用 → 引用先 までを表示に必要な範囲とする)
 */
const MAX_RENOTE_DETAIL_DEPTH = 2;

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
		this.reactionsBufferingService = this.moduleRef.get('ReactionsBufferingService');
		this.idService = this.moduleRef.get('IdService');
		this.cacheService = this.moduleRef.get('CacheService');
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

		if (meId == null) {
			// 匿名向けの判定は REST list/detail・feed・AP・scan補充と同じ中央述語へ寄せる。
			// プライバシー設定なので、キャッシュ (他プロセスでは最大 1 分古い) ではなく DB の最新値で判定する
			// (packMany から渡されるプロフィールもリクエストのたびに DB から一括取得した最新値)
			const profile = profileHint !== undefined
				? profileHint
				: await this.userProfilesRepository.findOneBy({ userId: packedNote.userId });
			return !isNoteVisibleToAnonymousVisitor({
				note: {
					visibility: packedNote.visibility,
					localOnly: packedNote.localOnly ?? false,
					createdAt: new Date(packedNote.createdAt),
				},
				author: {
					host: packedNote.user.host,
					requireSigninToViewContents: packedNote.user.requireSigninToViewContents ?? false,
					makeNotesHiddenBefore: packedNote.user.makeNotesHiddenBefore ?? null,
					makeNotesFollowersOnlyBefore: packedNote.user.makeNotesFollowersOnlyBefore ?? null,
				},
				profile,
				ugcVisibilityForVisitor: this.meta.ugcVisibilityForVisitor,
			});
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
		packedNote.deleteAt = undefined;
		packedNote.deliveryTargets = undefined;
		packedNote.hasDeliveryTargets = undefined;
		packedNote.isHidden = true;
		// TODO: hiddenReason みたいなのを提供しても良さそう
	}

	@bindThis
	private async populatePoll(note: Pick<MiNote, 'id'>, meId: MiUser['id'] | null) {
		// ノート取得後の削除で poll だけ先に消えていても、詳細取得全体を 500 にしない。
		const poll = await this.pollsRepository.findOneBy({ noteId: note.id });
		if (poll == null) return undefined;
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
			/** ストリーミング内部配送用に配送先制御の有無だけを保持する。配信時に閲覧者ごとへ再分別する前提でのみ使う */
			preserveDeliveryTargetRestriction?: boolean;
			_depth_?: number;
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
			preserveDeliveryTargetRestriction: false,
		}, options);

		const meId = me ? me.id : null;
		// packMany や返信・リノート先の pack では判定済みの値が渡されるので、ノートごとにロールを評価し直さない
		const isAdmin = opts._hint_?.isAdmin ?? (meId ? await this.roleService.isAdministrator({ id: meId }) : false);
		const depth = opts._depth_ ?? 0;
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

		const normalizedDeliveryTargets = normalizeDeliveryTargets(note.deliveryTargets);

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
			reactionEmojis: this.customEmojiService.populateEmojis(reactionEmojiNames, host),
			reactionAndUserPairCache: opts.withReactionAndUserPairCache ? reactionAndUserPairCache : undefined,
			emojis: host != null ? this.customEmojiService.populateEmojis(note.emojis, host) : undefined,
			tags: note.tags.length > 0 ? note.tags : undefined,
			fileIds: note.fileIds,
			files: packedFiles != null ? this.packAttachedFiles(note.fileIds, packedFiles) : this.driveFileEntityService.packManyByIds(note.fileIds),
			replyId: note.replyId,
			renoteId: note.renoteId,
			channelId: note.channelId ?? undefined,
			channel: channel ? {
				id: channel.id,
				name: channel.name,
				color: /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(channel.color) ? channel.color : '#86b300',
				isSensitive: channel.isSensitive,
				allowRenoteToExternal: channel.allowRenoteToExternal,
				userId: channel.userId,
			} : undefined,
			mentions: note.mentions.length > 0 ? note.mentions : undefined,
			hasPoll: note.hasPoll || undefined,
			deliveryTargets: normalizedDeliveryTargets ?? undefined,
			hasDeliveryTargets: normalizedDeliveryTargets != null && (
				normalizedDeliveryTargets.mode === 'include' || normalizedDeliveryTargets.hosts.length > 0
			),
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
					preserveDeliveryTargetRestriction: opts.preserveDeliveryTargetRestriction,
					_hint_: { ...options?._hint_, isAdmin },
				})) : undefined,

				// そもそもJOINしていない場合はundefined、JOINしたけど存在していなかった場合はnullで区別される
				renote: (note.renoteId && note.renote === null) ? null : note.renoteId ? nullIfEntityNotFound(this.pack(note.renote ?? note.renoteId, me, {
					// renote 先を詳細に含めるのは一定の深さまでとする
					detail: depth < MAX_RENOTE_DETAIL_DEPTH,
					skipHide: opts.skipHide,
					withReactionAndUserPairCache: opts.withReactionAndUserPairCache,
					preserveDeliveryTargetRestriction: opts.preserveDeliveryTargetRestriction,
					_depth_: depth + 1,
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

		// deliveryTargets/deleteAt は配送ポリシーの内部情報なので、匿名および隠匿対象のノートには開示しない。
		// hasDeliveryTargets も同様に扱い、ストリーミング内部配送では配信直前に閲覧者ごとへ落とす。
		if (meId == null || packed.isHidden) {
			packed.deleteAt = undefined;
			packed.deliveryTargets = undefined;
		}
		if ((meId == null && !opts.preserveDeliveryTargetRestriction) || packed.isHidden) {
			packed.hasDeliveryTargets = undefined;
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
		const users = new Map<MiUser['id'], MiUser['id'] | MiUser>();
		for (const user of [
			...notes.map(({ user, userId }) => user ?? userId),
			...notes.map(({ replyUserId }) => replyUserId).filter(x => x != null),
			...notes.map(({ renoteUserId }) => renoteUserId).filter(x => x != null),
		]) {
			const userId = typeof user === 'string' ? user : user.id;
			if (typeof user !== 'string' || !users.has(userId)) {
				users.set(userId, user);
			}
		}
		const packedUsers = await this.userEntityService.packMany([...users.values()], me)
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

		if (meId == null) return packedNotes.filter(note => !note.isHidden);

		const profile = await this.cacheService.userProfileCache.fetch(meId);
		const blockedInstances = new Set(profile.blockedInstances ?? []);
		if (blockedInstances.size === 0) return packedNotes;

		const blockedByChain = await Promise.all(notes.map(note => this.isNoteChainBlocked(note, blockedInstances)));
		return packedNotes.filter((note, i) => !blockedByChain[i] && !isInstanceBlocked(note, blockedInstances));
	}

	/**
	 * 表示用のリノート詳細を深さ制限で省略しても、ブロック判定は引用チェーン全体を見る。
	 * packed note に残る renoteId からも不足分を読み込む
	 */
	@bindThis
	public async isNoteChainBlocked(note: MiNote | Packed<'Note'>, blockedInstances: ReadonlySet<string>): Promise<boolean> {
		if (blockedInstances.size === 0) return false;

		const seen = new Set<string>();
		let current: MiNote | Packed<'Note'> | null = note;
		while (current != null) {
			if (typeof current.id === 'string') {
				if (seen.has(current.id)) return false;
				seen.add(current.id);
			}

			if (blockedInstances.has((current as MiNote).userHost ?? current.user?.host ?? '')) return true;
			if (blockedInstances.has((current as MiNote).replyUserHost ?? current.reply?.user?.host ?? '')) return true;
			if (blockedInstances.has((current as MiNote).renoteUserHost ?? current.renote?.user?.host ?? '')) return true;

			if (current.renote != null) {
				current = current.renote as MiNote | Packed<'Note'>;
			} else if (current.renoteId != null) {
				current = await this.noteLoader.load(current.renoteId).catch(() => null);
			} else {
				current = null;
			}
		}

		return false;
	}

	@bindThis
	public aggregateNoteEmojis(notes: MiNote[]) {
		const emojis: { name: string | null; host: string | null; }[] = [];
		const pushEmojis = (names: string[], host: string | null) => {
			for (const name of names) {
				emojis.push(this.customEmojiService.parseEmojiStr(name, host));
			}
		};

		const processedUserIds = new Set<MiUser['id']>();
		const pushUserEmojis = (user: MiUser, host: string | null) => {
			if (processedUserIds.has(user.id)) return;
			processedUserIds.add(user.id);
			pushEmojis(user.emojis, host);
		};

		for (const note of notes) {
			pushEmojis(note.emojis, note.userHost);
			if (note.renote) {
				pushEmojis(note.renote.emojis, note.renote.userHost);
				if (note.renote.user) {
					pushUserEmojis(note.renote.user, note.renote.userHost);
				}
			}
			for (const reaction of Object.keys(note.reactions)) {
				const decoded = this.reactionService.decodeReaction(reaction);
				if (decoded.name != null) emojis.push({ name: decoded.name, host: decoded.host ?? null });
			}
			if (note.user) {
				pushUserEmojis(note.user, note.userHost);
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
		// 匿名訪問者には hidden ノートの存在自体を返さない。
		// サーバー設定・作者設定・時限降格・プロフィールの非公開設定を pack 層と同じ
		// 共有述語で先に除外し、件数だけの部分形状にも残さない。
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

		const anonymousProfiles = new Map<MiUser['id'], MiUserProfile | null>();
		if (meId == null) {
			const authorIds = [...new Set(fetched.map(note => note.userId))];
			const profiles = await this.userProfilesRepository.findBy({ userId: In(authorIds) });
			for (const authorId of authorIds) {
				anonymousProfiles.set(authorId, profiles.find(profile => profile.userId === authorId) ?? null);
			}
		}

		const notes: MiNote[] = [];
		for (const rawNote of fetched) {
			let note = rawNote;
			const createdAtDate = this.idService.parse(rawNote.id).date;
			const createdAt = createdAtDate.toISOString();
			const author = await this.cacheService.findUserById(rawNote.userId);
			if (meId == null) {
				if (!isNoteVisibleToAnonymousVisitor({
					note: { visibility: rawNote.visibility, localOnly: rawNote.localOnly, createdAt: createdAtDate },
					author,
					profile: anonymousProfiles.get(rawNote.userId) ?? null,
					ugcVisibilityForVisitor: this.meta.ugcVisibilityForVisitor,
				})) continue;
			} else {
				// 時限でフォロワー限定になるノートの公開範囲ダウングレードは
				// pack() の treatVisibility と同じく適用する(作者と管理者は shouldHideNote 準拠で免除)
				if (!isAdmin && meId !== rawNote.userId &&
					(rawNote.visibility === 'public' || rawNote.visibility === 'public_non_ltl' || rawNote.visibility === 'home') &&
					shouldHideNoteByTime(author.makeNotesFollowersOnlyBefore, createdAt)) {
					note = { ...rawNote, visibility: 'followers' as const };
				}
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

			return this.customEmojiService.populateEmojis(reactionEmojiNames, note.userHost).then(reactionEmojis => ({
				id: note.id,
				reactions,
				reactionEmojis,
			}));
		});

		return await Promise.all(packings);
	}
}
