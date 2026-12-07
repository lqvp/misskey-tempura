/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DataSource, In, IsNull, Not } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { EmojisRepository, NoteReactionsRepository, UsersRepository, NotesRepository, MiMeta } from '@/models/_.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import type { MiRemoteUser, MiUser } from '@/models/User.js';
import type { MiNote } from '@/models/Note.js';
import { IdService } from '@/core/IdService.js';
import { MiNoteReaction } from '@/models/NoteReaction.js';
import { MiFollowing } from '@/models/Following.js';
import { MiInstance } from '@/models/Instance.js';
import { isDuplicateKeyValueError } from '@/misc/is-duplicate-key-value-error.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { NotificationService } from '@/core/NotificationService.js';
import PerUserReactionsChart from '@/core/chart/charts/per-user-reactions.js';
import { emojiRegex } from '@/misc/emoji-regex.js';
import { ApDeliverManagerService } from '@/core/activitypub/ApDeliverManagerService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { bindThis } from '@/decorators.js';
import { UtilityService } from '@/core/UtilityService.js';
import { UserBlockingService } from '@/core/UserBlockingService.js';
import { CustomEmojiService } from '@/core/CustomEmojiService.js';
import { RoleService } from '@/core/RoleService.js';
import { FeaturedService } from '@/core/FeaturedService.js';
import { trackPromise } from '@/misc/promise-tracker.js';
import { isQuote, isRenote } from '@/misc/is-renote.js';
import { ReactionsBufferingService } from '@/core/ReactionsBufferingService.js';
import { createDeliveryTargetPolicy } from '@/misc/delivery-targets.js';
import { PER_NOTE_REACTION_USER_PAIR_CACHE_MAX } from '@/const.js';
import { isRemoteEmojiReferenceName } from '@/misc/remote-emoji-reference.js';
import type { Config } from '@/config.js';
import type { MiEmoji } from '@/models/Emoji.js';
import type { IActivity } from '@/core/activitypub/type.js';

const FALLBACK = '\u2764';

const legacies: Record<string, string> = {
	'like': '👍',
	'love': '\u2764', // ハート、異体字セレクタを入れない
	'laugh': '😆',
	'hmm': '🤔',
	'surprise': '😮',
	'congrats': '🎉',
	'angry': '💢',
	'confused': '😥',
	'rip': '😇',
	'pudding': '🍮',
	'star': '⭐',
};

type DecodedReaction = {
	/**
	 * リアクション名 (Unicode Emoji or ':name@hostname' or ':name@.')
	 */
	reaction: string;

	/**
	 * name (カスタム絵文字の場合name, Emojiクエリに使う)
	 */
	name?: string;

	/**
	 * host (カスタム絵文字の場合host, Emojiクエリに使う)
	 */
	host?: string | null;
};

const isCustomEmojiRegexp = /^:([\w+.-]+)(?:@\.)?:$/;
export const decodeCustomEmojiRegexp = /^:([\w+.-]+)(?:@([\w.-]+))?:$/;

@Injectable()
export class ReactionService {
	constructor(
		@Inject(DI.db)
		private db: DataSource,

		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,

		@Inject(DI.noteReactionsRepository)
		private noteReactionsRepository: NoteReactionsRepository,

		@Inject(DI.emojisRepository)
		private emojisRepository: EmojisRepository,

		@Inject(DI.config)
		private config: Config,

		private utilityService: UtilityService,
		private customEmojiService: CustomEmojiService,
		private roleService: RoleService,
		private userEntityService: UserEntityService,
		private noteEntityService: NoteEntityService,
		private userBlockingService: UserBlockingService,
		private reactionsBufferingService: ReactionsBufferingService,
		private idService: IdService,
		private featuredService: FeaturedService,
		private globalEventService: GlobalEventService,
		private apRendererService: ApRendererService,
		private apDeliverManagerService: ApDeliverManagerService,
		private notificationService: NotificationService,
		private perUserReactionsChart: PerUserReactionsChart,
	) {
	}

	private async resolveReaction(user: { id: MiUser['id']; host: MiUser['host'] }, note: MiNote, _reaction?: string | null): Promise<string> {
		let reaction = _reaction ?? FALLBACK;

		if (note.reactionAcceptance === 'likeOnly' || ((note.reactionAcceptance === 'likeOnlyForRemote' || note.reactionAcceptance === 'nonSensitiveOnlyForLocalLikeOnlyForRemote') && (user.host != null))) {
			reaction = '\u2764';
		} else if (_reaction != null) {
			const custom = reaction.match(decodeCustomEmojiRegexp);
			if (custom) {
				const reacterHost = this.utilityService.toPunyNullable(user.host);
				const localHost = this.utilityService.toPunyNullable(this.config.host);

				let emoji: MiEmoji | null = null;

				let name = custom[1];
				const noteHost = note.userHost;
				const emojiDeclaratedHostRaw = custom.at(2);
				const emojiDeclaratedHost = emojiDeclaratedHostRaw == null
					? undefined
					: emojiDeclaratedHostRaw === '.'
						? null
						: this.utilityService.toPunyNullable(emojiDeclaratedHostRaw);
				const resolvedDeclaratedHost = emojiDeclaratedHost === localHost ? null : emojiDeclaratedHost;

				let hostsToSearch: (string | null | undefined)[] = [];

				if (!reacterHost) {
					if (resolvedDeclaratedHost !== undefined) {
						hostsToSearch = [resolvedDeclaratedHost, null, noteHost];
					} else {
						hostsToSearch = [null, noteHost];
					}
				} else {
					if (resolvedDeclaratedHost === null) {
						// 配送元が受信側サーバーの絵文字を明示して再利用した場合は、
						// actor側cacheへフォールバックする前にローカル絵文字として集約する。
						// ただしノート本文用の参照ショートコードは後段で元絵文字へ解決する。
						hostsToSearch = isRemoteEmojiReferenceName(name) ? [null] : [null, reacterHost, noteHost];
					} else if (resolvedDeclaratedHost !== undefined) {
						// 第三者ホストの絵文字でも、配送に添付されたtagはactor側ホストの
						// cacheとして登録されるため、宣言ホストで見つからなければactor側も見る。
						hostsToSearch = [resolvedDeclaratedHost, reacterHost];
					} else {
						hostsToSearch = [reacterHost];
					}
				}

				const hosts = [...new Set(hostsToSearch.filter((x): x is string | null => x !== undefined))];

				// ノート本文用のリモート絵文字参照でリアクションされた場合は、
				// 参照先の通常のリモート絵文字リアクション (`:name@host:`) に正規化する。
				// 自ホスト明示 (`:re_x@.:` / `:re_id@selfhost:`) でも参照として扱う。
				const shouldResolveReference = resolvedDeclaratedHost === null || (!reacterHost && resolvedDeclaratedHost === undefined);
				let referenceResolutionAttempted = false;
				const resolveReference = async () => {
					if (!shouldResolveReference || referenceResolutionAttempted) return;
					referenceResolutionAttempted = true;

					const referencedEmoji = await this.customEmojiService.resolveRemoteEmojiReferenceFresh(name);
					if (referencedEmoji != null) {
						emoji = referencedEmoji;
						name = referencedEmoji.name;
					}
				};

				for (const host of hosts) {
					if (emoji == null && host !== null) await resolveReference();
					if (emoji) break;

					emoji = host == null
						? (await this.customEmojiService.localEmojisCache.fetch()).get(name) ?? await this.customEmojiService.getEmojiByName(name)
						: await this.emojisRepository.findOneBy({
							host: host,
							name,
						});
				}

				if (emoji == null) await resolveReference();

				const resolvedEmoji = emoji;
				if (resolvedEmoji) {
					const canUseLocalOnlyEmoji = note.userHost === reacterHost && (note.renoteUserHost == null || note.renoteUserHost === reacterHost);

					if ((!resolvedEmoji.localOnly || canUseLocalOnlyEmoji) && (resolvedEmoji.roleIdsThatCanBeUsedThisEmojiAsReaction.length === 0 || (await this.roleService.getUserRoles(user.id)).some(r => resolvedEmoji.roleIdsThatCanBeUsedThisEmojiAsReaction.includes(r.id)))) {
						reaction = resolvedEmoji.host ? `:${name}@${resolvedEmoji.host}:` : `:${name}:`;

						if ((note.reactionAcceptance === 'nonSensitiveOnly' || note.reactionAcceptance === 'nonSensitiveOnlyForLocalLikeOnlyForRemote') && resolvedEmoji.isSensitive) {
							reaction = FALLBACK;
						}

						if (reacterHost != null && this.utilityService.isMediaSilencedHost(this.meta.mediaSilencedHosts, reacterHost)) {
							reaction = FALLBACK;
						}
					} else {
						reaction = FALLBACK;
					}
				} else {
					reaction = FALLBACK;
				}
			} else {
				reaction = this.normalize(reaction);
			}
		}

		return reaction;
	}

	private resolveReactionForDeletion(_reaction: string | null | undefined, userHost: MiUser['host']): string {
		const reaction = _reaction ?? FALLBACK;
		const custom = reaction.match(decodeCustomEmojiRegexp);

		if (custom) {
			const name = custom[1];
			const declaredHost = custom[2];
			if (declaredHost == null) {
				return userHost == null ? `:${name}:` : `:${name}@${userHost}:`;
			}
			if (declaredHost === '.' || this.utilityService.toPuny(declaredHost) === this.utilityService.toPuny(this.config.host)) {
				return `:${name}:`;
			}
			return `:${name}@${this.utilityService.toPuny(declaredHost)}:`;
		}

		return this.normalize(reaction);
	}

	private async getReactionRecipientHosts(user: { id: MiUser['id'] }, note: MiNote): Promise<string[]> {
		const hosts = new Set<string>();

		if (note.userHost != null) {
			hosts.add(note.userHost);
		}

		if (['public', 'public_non_ltl', 'home', 'followers'].includes(note.visibility)) {
			const followings = await this.db.getRepository(MiFollowing).find({
				where: {
					followeeId: user.id,
					followerHost: Not(IsNull()),
				},
				select: {
					followerHost: true,
				},
			});
			const deliveryTargetPolicy = createDeliveryTargetPolicy(note.deliveryTargets);
			for (const following of followings) {
				if (following.followerHost != null && (deliveryTargetPolicy == null || deliveryTargetPolicy.allowsHost(following.followerHost))) {
					hosts.add(following.followerHost);
				}
			}
		} else if (note.visibility === 'specified') {
			const visibleUsers = await Promise.all(note.visibleUserIds.map(id => this.usersRepository.findOneBy({ id })));
			for (const visibleUser of visibleUsers) {
				if (visibleUser?.host != null) hosts.add(visibleUser.host);
			}
		}

		return [...hosts];
	}

	private async splitReactionRecipientHostsByCapability(hosts: string[]): Promise<{ capableHosts: string[]; legacyHosts: string[] }> {
		if (hosts.length === 0) return { capableHosts: [], legacyHosts: [] };

		const instances = await this.db.getRepository(MiInstance).find({
			where: {
				host: In(hosts),
			},
			select: {
				host: true,
				supportsMultipleReactions: true,
			},
		});
		const capable = new Set(instances.filter(instance => instance.supportsMultipleReactions).map(instance => instance.host));

		return {
			capableHosts: hosts.filter(host => capable.has(host)),
			legacyHosts: hosts.filter(host => !capable.has(host)),
		};
	}

	private async deliverReactionActivityToHosts(user: { id: MiUser['id']; host: null }, note: MiNote, content: IActivity, hosts: string[]): Promise<void> {
		if (hosts.length === 0) return;

		const hostSet = new Set(hosts);
		const dm = this.apDeliverManagerService.createDeliverManager(user, content);

		if (note.userHost != null) {
			const reactee = await this.usersRepository.findOneBy({ id: note.userId });
			if (reactee?.host != null && hostSet.has(reactee.host)) {
				dm.addDirectRecipe(reactee as MiRemoteUser);
			}
		}

		if (['public', 'public_non_ltl', 'home', 'followers'].includes(note.visibility)) {
			dm.addSelectiveFollowersRecipe({
				mode: 'include',
				hosts,
			});
		} else if (note.visibility === 'specified') {
			const visibleUsers = await Promise.all(note.visibleUserIds.map(id => this.usersRepository.findOneBy({ id })));
			for (const visibleUser of visibleUsers) {
				if (visibleUser?.host != null && hostSet.has(visibleUser.host)) {
					dm.addDirectRecipe(visibleUser as MiRemoteUser);
				}
			}
		}

		trackPromise(dm.execute());
	}

	@bindThis
	public async create(user: { id: MiUser['id']; host: MiUser['host']; isBot: MiUser['isBot'] }, note: MiNote, _reaction?: string | null) {
		// Check blocking
		if (note.userId !== user.id) {
			const blocked = await this.userBlockingService.checkBlocked(note.userId, user.id);
			if (blocked) {
				throw new IdentifiableError('e70412a4-7197-4726-8e74-f3e0deb92aa7');
			}
		}

		// check visibility
		if (!await this.noteEntityService.isVisibleForMe(note, user.id)) {
			throw new IdentifiableError('68e9d2d1-48bf-42c2-b90a-b20e09fd3d48', 'Note not accessible for you.');
		}

		// Check if note is Renote
		if (isRenote(note) && !isQuote(note)) {
			throw new IdentifiableError('12c35529-3c79-4327-b1cc-e2cf63a71925', 'You cannot react to Renote.');
		}

		const reaction = await this.resolveReaction(user, note, _reaction);

		if (/['\\]/.test(reaction)) {
			throw new IdentifiableError('ea07adfd-4fe2-4075-b8cd-b2403944516e', 'Invalid reaction.');
		}

		const record: MiNoteReaction = {
			id: this.idService.gen(),
			noteId: note.id,
			userId: user.id,
			reaction,
		};

		const policies = await this.roleService.getUserPolicies(user.id);
		const reactionLimit = Math.min(20, Math.max(0, policies.reactionsPerNoteLimit));

		await this.db.transaction(async transactionalEntityManager => {
			await transactionalEntityManager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`note-reaction:${note.id}:${user.id}`]);

			const reactionRepository = transactionalEntityManager.getRepository(MiNoteReaction);
			const alreadyExists = await reactionRepository.exists({
				where: {
					noteId: note.id,
					userId: user.id,
					reaction,
				},
			});
			if (alreadyExists) {
				throw new IdentifiableError('51c42bb4-931a-456b-bff7-e5a8a70dd298');
			}

			const reactionCount = await reactionRepository.countBy({
				noteId: note.id,
				userId: user.id,
			});
			if (reactionCount >= reactionLimit) {
				throw new IdentifiableError('861849e9-da09-4f9c-8d78-1ca4a979fba8', 'Too many reactions.');
			}

			try {
				await reactionRepository.insert(record);
			} catch (e) {
				if (isDuplicateKeyValueError(e)) {
					throw new IdentifiableError('51c42bb4-931a-456b-bff7-e5a8a70dd298');
				}
				throw e;
			}
		});

		// Increment reactions count
		if (this.meta.enableReactionsBuffering) {
			await this.reactionsBufferingService.create(note.id, user.id, reaction, note.reactionAndUserPairCache);
		} else {
			await this.notesRepository.createQueryBuilder().update()
				.set({
					reactions: () => `jsonb_set("reactions", ARRAY[:reaction], (COALESCE("reactions"->>:reaction, '0')::int + 1)::text::jsonb)`,
					...(note.reactionAndUserPairCache.length < PER_NOTE_REACTION_USER_PAIR_CACHE_MAX ? {
						reactionAndUserPairCache: () => `array_append("reactionAndUserPairCache", :pair)`,
					} : {}),
				})
				.where('id = :id', { id: note.id })
				.setParameters({ reaction, pair: `${user.id}/${reaction}` })
				.execute();
		}

		// 30%の確率、セルフではない、3日以内に投稿されたノートの場合ハイライト用ランキング更新
		if (
			Math.random() < 0.3 &&
			note.userId !== user.id &&
			(Date.now() - this.idService.parse(note.id).date.getTime()) < 1000 * 60 * 60 * 24 * 3
		) {
			if (note.channelId != null) {
				if (note.replyId == null) {
					this.featuredService.updateInChannelNotesRanking(note.channelId, note.id, 1);
				}
			} else {
				if (note.visibility === 'public' && note.userHost == null && note.replyId == null) {
					this.featuredService.updateGlobalNotesRanking(note.id, 1);
					this.featuredService.updatePerUserNotesRanking(note.userId, note.id, 1);
				}
			}
		}

		if (this.meta.enableChartsForRemoteUser || (user.host == null)) {
			this.perUserReactionsChart.update(user, note);
		}

		// カスタム絵文字リアクションだったら絵文字情報も送る
		const decodedReaction = this.decodeReaction(reaction);

		const customEmoji = decodedReaction.name == null ? null : decodedReaction.host == null
			? (await this.customEmojiService.localEmojisCache.fetch()).get(decodedReaction.name)
			: await this.emojisRepository.findOne(
				{
					where: {
						name: decodedReaction.name,
						host: decodedReaction.host,
					},
				});

		this.globalEventService.publishNoteStream(note, 'reacted', {
			reaction: decodedReaction.reaction,
			emoji: customEmoji != null ? {
				name: customEmoji.host ? `${customEmoji.name}@${customEmoji.host}` : `${customEmoji.name}@.`,
				// || emoji.originalUrl してるのは後方互換性のため（publicUrlはstringなので??はだめ）
				url: customEmoji.publicUrl || customEmoji.originalUrl,
			} : null,
			userId: user.id,
		});

		// リアクションされたユーザーがローカルユーザーなら通知を作成
		if (note.userHost === null) {
			this.notificationService.createNotification(note.userId, 'reaction', {
				noteId: note.id,
				reaction: reaction,
			}, user.id);
		}

		//#region 配信
		if (this.userEntityService.isLocalUser(user) && !note.localOnly) {
			const content = this.apRendererService.addContext(await this.apRendererService.renderLike(record, note));
			const dm = this.apDeliverManagerService.createDeliverManager(user, content);
			if (note.userHost !== null) {
				const reactee = await this.usersRepository.findOneBy({ id: note.userId });
				dm.addDirectRecipe(reactee as MiRemoteUser);
			}

			if (['public', 'public_non_ltl', 'home', 'followers'].includes(note.visibility)) {
				if (note.deliveryTargets) {
					dm.addSelectiveFollowersRecipe(note.deliveryTargets);
				} else {
					dm.addFollowersRecipe();
				}
			} else if (note.visibility === 'specified') {
				const visibleUsers = await Promise.all(note.visibleUserIds.map(id => this.usersRepository.findOneBy({ id })));
				for (const u of visibleUsers.filter(u => u && this.userEntityService.isRemoteUser(u))) {
					dm.addDirectRecipe(u as MiRemoteUser);
				}
			}

			trackPromise(dm.execute());
		}
		//#endregion
	}

	@bindThis
	public async delete(user: { id: MiUser['id']; host: MiUser['host']; isBot: MiUser['isBot']; }, note: MiNote, _reaction?: string | null) {
		const reaction = this.resolveReactionForDeletion(_reaction, user.host);

		if (/['\\]/.test(reaction)) {
			throw new IdentifiableError('ea07adfd-4fe2-4075-b8cd-b2403944516e', 'Invalid reaction.');
		}

		// create 時に受け入れ設定 (likeOnly 等) や非センシティブ変換で ❤ に置き換えられて保存されている場合がある。
		// 変換前の絵文字で見つからないときは変換後の絵文字でも探す (連合の Undo Like は変換前の絵文字で届く)。
		const candidates = [reaction];
		const custom = _reaction?.match(decodeCustomEmojiRegexp);
		if (custom && user.host != null) {
			const name = custom[1];

			// 受信側参照 `:re_id@selfhost:` は create 時に元絵文字へ正規化される。
			const declaredHost = custom[2];
			const isSelfDeclaredHost = declaredHost === '.' || (declaredHost != null && this.utilityService.toPuny(declaredHost) === this.utilityService.toPuny(this.config.host));
			if (isSelfDeclaredHost) {
				const referencedEmoji = await this.customEmojiService.resolveRemoteEmojiReference(name);
				if (referencedEmoji != null) {
					candidates.push(`:${referencedEmoji.name}@${referencedEmoji.host}:`);
				}
			}

			// 第三者ホストの絵文字は、添付tag経由で actor ホストのcacheに解決されて保存されることがある。
			candidates.push(`:${name}@${this.utilityService.toPuny(user.host)}:`);
		}
		if (reaction !== FALLBACK && (
			note.reactionAcceptance === 'likeOnly' ||
			((note.reactionAcceptance === 'likeOnlyForRemote' || note.reactionAcceptance === 'nonSensitiveOnlyForLocalLikeOnlyForRemote') && user.host != null) ||
			note.reactionAcceptance === 'nonSensitiveOnly' ||
			note.reactionAcceptance === 'nonSensitiveOnlyForLocalLikeOnlyForRemote' ||
			(user.host != null && this.utilityService.isMediaSilencedHost(this.meta.mediaSilencedHosts, user.host))
		)) {
			candidates.push(FALLBACK);
		}

		let exist: MiNoteReaction | null = null;
		for (const candidate of candidates) {
			exist = await this.noteReactionsRepository.findOneBy({
				noteId: note.id,
				userId: user.id,
				reaction: candidate,
			});
			if (exist != null) break;
		}

		if (exist == null) {
			throw new IdentifiableError('60527ec9-b4cb-4a88-a6bd-32d3ad26817d', 'not reacted');
		}

		await this.deleteReaction(user, note, exist);
	}

	@bindThis
	public async deleteAll(user: { id: MiUser['id']; host: MiUser['host']; isBot: MiUser['isBot']; }, note: MiNote) {
		const exists = await this.noteReactionsRepository.find({
			where: {
				noteId: note.id,
				userId: user.id,
			},
			order: {
				id: 'ASC',
			},
		});

		if (exists.length === 0) {
			throw new IdentifiableError('60527ec9-b4cb-4a88-a6bd-32d3ad26817d', 'not reacted');
		}

		for (const exist of exists) {
			await this.deleteReaction(user, note, exist, false);
		}

		if (this.userEntityService.isLocalUser(user) && !note.localOnly) {
			await this.federateDeletedReactions(user, note, exists);
		}
	}

	private async federateDeletedReactions(user: { id: MiUser['id']; host: null }, note: MiNote, deletedReactions: MiNoteReaction[]): Promise<void> {
		if (deletedReactions.length === 0) return;

		const recipientHosts = await this.getReactionRecipientHosts(user, note);
		const remainingReactions = await this.noteReactionsRepository.find({
			where: {
				noteId: note.id,
				userId: user.id,
			},
			order: {
				id: 'ASC',
			},
		});
		const { capableHosts, legacyHosts } = await this.splitReactionRecipientHostsByCapability(recipientHosts);

		for (const deletedReaction of deletedReactions) {
			const undoContent = this.apRendererService.addContext(this.apRendererService.renderUndo(await this.apRendererService.renderLike(deletedReaction, note), user));
			await this.deliverReactionActivityToHosts(user, note, undoContent, capableHosts);
		}

		if (remainingReactions.length === 0) {
			const deletedReaction = deletedReactions.at(-1)!;
			const undoContent = this.apRendererService.addContext(this.apRendererService.renderUndo(await this.apRendererService.renderLike(deletedReaction, note), user));
			await this.deliverReactionActivityToHosts(user, note, undoContent, legacyHosts);
		} else {
			const replacement = remainingReactions.at(-1)!;
			const replacementContent = this.apRendererService.addContext(await this.apRendererService.renderLike(replacement, note));
			await this.deliverReactionActivityToHosts(user, note, replacementContent, legacyHosts);
		}
	}

	private async deleteReaction(user: { id: MiUser['id']; host: MiUser['host']; isBot: MiUser['isBot']; }, note: MiNote, exist: MiNoteReaction, federate = true) {
		const result = await this.noteReactionsRepository.delete(exist.id);

		if (result.affected !== 1) {
			throw new IdentifiableError('60527ec9-b4cb-4a88-a6bd-32d3ad26817d', 'not reacted');
		}

		// Decrement reactions count
		if (this.meta.enableReactionsBuffering) {
			await this.reactionsBufferingService.delete(note.id, user.id, exist.reaction);
		} else {
			await this.notesRepository.createQueryBuilder().update()
				.set({
					reactions: () => `jsonb_set("reactions", ARRAY[:reaction], (COALESCE("reactions"->>:reaction, '0')::int - 1)::text::jsonb)`,
					reactionAndUserPairCache: () => `array_remove("reactionAndUserPairCache", :pair)`,
				})
				.where('id = :id', { id: note.id })
				.setParameters({ reaction: exist.reaction, pair: `${user.id}/${exist.reaction}` })
				.execute();
		}

		this.globalEventService.publishNoteStream(note, 'unreacted', {
			reaction: this.decodeReaction(exist.reaction).reaction,
			userId: user.id,
		});

		//#region 配信
		if (federate && this.userEntityService.isLocalUser(user) && !note.localOnly) {
			await this.federateDeletedReactions(user, note, [exist]);
		}
		//#endregion
	}

	/**
	 * - 文字列タイプのレガシーな形式のリアクションを現在の形式に変換する
	 * - ローカルのリアクションのホストを `@.` にする（`decodeReaction()`の効果）
	 */
	@bindThis
	public convertLegacyReaction(reaction: string): string {
		reaction = this.decodeReaction(reaction).reaction;
		if (Object.keys(legacies).includes(reaction)) return legacies[reaction];
		return reaction;
	}

	// TODO: 廃止
	/**
	 * - 文字列タイプのレガシーな形式のリアクションを現在の形式に変換する
	 * - ローカルのリアクションのホストを `@.` にする（`decodeReaction()`の効果）
	 * - データベース上には存在する「0個のリアクションがついている」という情報を削除する
	 */
	@bindThis
	public convertLegacyReactions(reactions: MiNote['reactions']): MiNote['reactions'] {
		return Object.entries(reactions)
			.filter(([, count]) => {
				// `ReactionService.prototype.delete`ではリアクション削除時に、
				// `MiNote['reactions']`のエントリの値をデクリメントしているが、
				// デクリメントしているだけなのでエントリ自体は0を値として持つ形で残り続ける。
				// そのため、この処理がなければ、「0個のリアクションがついている」ということになってしまう。
				return count > 0;
			})
			.map(([reaction, count]) => {
				const key = this.convertLegacyReaction(reaction);

				return [key, count] as const;
			})
			.reduce<MiNote['reactions']>((acc, [key, count]) => {
				// unchecked indexed access
				const prevCount = acc[key] as number | undefined;

				acc[key] = (prevCount ?? 0) + count;

				return acc;
			}, {});
	}

	@bindThis
	public normalize(reaction: string | null): string {
		if (reaction == null) return FALLBACK;

		// 文字列タイプのリアクションを絵文字に変換
		if (Object.keys(legacies).includes(reaction)) return legacies[reaction];

		// Unicode絵文字
		const match = emojiRegex.exec(reaction);
		if (match) {
			// 合字を含む1つの絵文字
			const unicode = match[0];

			// 異体字セレクタ除去
			return unicode.match('\u200d') ? unicode : unicode.replace(/\ufe0f/g, '');
		}

		return FALLBACK;
	}

	@bindThis
	public decodeReaction(str: string): DecodedReaction {
		const custom = str.match(decodeCustomEmojiRegexp);

		if (custom) {
			const name = custom[1];
			const host = custom[2] ?? null;

			return {
				reaction: `:${name}@${host ?? '.'}:`,	// ローカル分は@以降を省略するのではなく.にする
				name,
				host,
			};
		}

		return {
			reaction: str,
			name: undefined,
			host: undefined,
		};
	}
}
