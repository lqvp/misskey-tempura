/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import RE2 from 're2';
import * as mfm from 'mfm-js';
import { Inject, Injectable } from '@nestjs/common';
import ms from 'ms';
import { findOne } from 'domutils';
import { collectProfileEmojis } from '@/misc/collect-profile-emojis.js';
import { extractHashtags } from '@/misc/extract-hashtags.js';
import * as Acct from '@/misc/acct.js';
import type { UsersRepository, DriveFilesRepository, MiMeta, UserProfilesRepository, PagesRepository, UserListsRepository } from '@/models/_.js';
import type { MiLocalUser, MiUser } from '@/models/User.js';
import { birthdaySchema, listenbrainzSchema, descriptionSchema, fieldNameSchema, fieldValueSchema, followedMessageSchema, locationSchema, nameSchema } from '@/models/User.js';
import { MAX_USER_EMOJIS } from '@/const.js';
import type { MiUserProfile } from '@/models/UserProfile.js';
import { normalizeTag } from '@/misc/normalize-tag.js';
import { langmap } from '@/misc/langmap.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { UserFollowingService } from '@/core/UserFollowingService.js';
import { AccountUpdateService } from '@/core/AccountUpdateService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { HashtagService } from '@/core/HashtagService.js';
import { DI } from '@/di-symbols.js';
import { RolePolicies, RoleService } from '@/core/RoleService.js';
import { CacheService } from '@/core/CacheService.js';
import { RemoteUserResolveService } from '@/core/RemoteUserResolveService.js';
import { DriveFileEntityService } from '@/core/entities/DriveFileEntityService.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import type { Config } from '@/config.js';
import { AvatarDecorationService, isImportedAvatarDecoration } from '@/core/AvatarDecorationService.js';
import { notificationRecieveConfig } from '@/models/json-schema/user.js';
import { receiveSpecifiedNotesFromVisibilities } from '@/types.js';
import { parseUntrustedHtmlStream } from '@/misc/parse-untrusted-html.js';
import { ApiLoggerService } from '../../ApiLoggerService.js';
import { ApiError } from '../../error.js';

export const meta = {
	tags: ['account'],

	requireCredential: true,

	kind: 'write:account',

	limit: {
		duration: ms('1hour'),
		max: 20,
	},

	errors: {
		noSuchUserList: {
			message: 'No such user list.',
			code: 'NO_SUCH_USER_LIST',
			id: 'a9c8e1f2-3b4d-4c5e-9f6a-7b8c9d0e1f2a',
		},

		noSuchAvatar: {
			message: 'No such avatar file.',
			code: 'NO_SUCH_AVATAR',
			id: '539f3a45-f215-4f81-a9a8-31293640207f',
		},

		noSuchBanner: {
			message: 'No such banner file.',
			code: 'NO_SUCH_BANNER',
			id: '0d8f5629-f210-41c2-9433-735831a58595',
		},

		avatarNotAnImage: {
			message: 'The file specified as an avatar is not an image.',
			code: 'AVATAR_NOT_AN_IMAGE',
			id: 'f419f9f8-2f4d-46b1-9fb4-49d3a2fd7191',
		},

		bannerNotAnImage: {
			message: 'The file specified as a banner is not an image.',
			code: 'BANNER_NOT_AN_IMAGE',
			id: '75aedb19-2afd-4e6d-87fc-67941256fa60',
		},

		avatarIsSensitive: {
			message: 'The file specified as an avatar is marked as sensitive.',
			code: 'AVATAR_IS_SENSITIVE',
			id: '71bb5e53-4742-4609-b465-36081e131208',
		},

		bannerIsSensitive: {
			message: 'The file specified as a banner is marked as sensitive.',
			code: 'BANNER_IS_SENSITIVE',
			id: 'e148b34c-9f33-4300-93e0-7817008fb366',
		},

		noSuchPage: {
			message: 'No such page.',
			code: 'NO_SUCH_PAGE',
			id: '8e01b590-7eb9-431b-a239-860e086c408e',
		},

		invalidRegexp: {
			message: 'Invalid Regular Expression.',
			code: 'INVALID_REGEXP',
			id: '0d786918-10df-41cd-8f33-8dec7d9a89a5',
		},

		tooManyMutedWords: {
			message: 'Too many muted words.',
			code: 'TOO_MANY_MUTED_WORDS',
			id: '010665b1-a211-42d2-bc64-8f6609d79785',
		},

		invalidInstanceHost: {
			message: 'Invalid instance host.',
			code: 'INVALID_INSTANCE_HOST',
			id: '76f19352-0faa-479b-a112-ef81fcc645b4',
			httpStatusCode: 422,
		},

		cannotBlockLocalInstance: {
			message: 'You cannot block the local instance.',
			code: 'CANNOT_BLOCK_LOCAL_INSTANCE',
			id: '78957968-8b0a-42d0-be0a-869b6f52772c',
			httpStatusCode: 422,
		},

		noSuchUser: {
			message: 'No such user.',
			code: 'NO_SUCH_USER',
			id: 'fcd2eef9-a9b2-4c4f-8624-038099e90aa5',
		},

		uriNull: {
			message: 'User ActivityPup URI is null.',
			code: 'URI_NULL',
			id: 'bf326f31-d430-4f97-9933-5d61e4d48a23',
		},

		forbiddenToSetYourself: {
			message: 'You can\'t set yourself as your own alias.',
			code: 'FORBIDDEN_TO_SET_YOURSELF',
			id: '25c90186-4ab0-49c8-9bba-a1fa6c202ba4',
		},

		restrictedByRole: {
			message: 'This feature is restricted by your role.',
			code: 'RESTRICTED_BY_ROLE',
			id: '8feff0ba-5ab5-585b-31f4-4df816663fad',
		},

		monoIconEnforced: {
			message: 'Custom avatar is disabled by role policy.',
			code: 'MONO_ICON_ENFORCED',
			id: 'e3c47a15-9d62-4f8b-b034-7a5c2e91d68f',
			httpStatusCode: 403,
		},

		nameContainsProhibitedWords: {
			message: 'Your new name contains prohibited words.',
			code: 'YOUR_NAME_CONTAINS_PROHIBITED_WORDS',
			id: '0b3f9f6a-2f4d-4b1f-9fb4-49d3a2fd7191',
			httpStatusCode: 422,
		},
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		ref: 'MeDetailed',
	},
} as const;

const muteWords = { type: 'array', items: { oneOf: [
	{ type: 'array', items: { type: 'string' } },
	{ type: 'string' },
] } } as const;

/** 上限は30日程度にしておく */
const FOLLOW_APPROVAL_MAX_SECONDS = 30 * 24 * 60 * 60;

export const paramDef = {
	type: 'object',
	properties: {
		name: { ...nameSchema, nullable: true },
		description: { ...descriptionSchema, nullable: true },
		followedMessage: { ...followedMessageSchema, nullable: true },
		location: { ...locationSchema, nullable: true },
		birthday: { ...birthdaySchema, nullable: true },
		listenbrainz: { ...listenbrainzSchema, nullable: true },
		lang: { type: 'string', enum: [null, ...Object.keys(langmap)] as string[], nullable: true },
		avatarId: { type: 'string', format: 'misskey:id', nullable: true },
		avatarDecorations: { type: 'array', maxItems: 16, items: {
			type: 'object',
			properties: {
				id: { type: 'string', format: 'misskey:id' },
				angle: { type: 'number', nullable: true, maximum: 0.5, minimum: -0.5 },
				flipH: { type: 'boolean', nullable: true },
				offsetX: { type: 'number', nullable: true, maximum: 0.25, minimum: -0.25 },
				offsetY: { type: 'number', nullable: true, maximum: 0.25, minimum: -0.25 },
				showBehind: { type: 'boolean', nullable: true },
			},
			required: ['id'],
		} },
		bannerId: { type: 'string', format: 'misskey:id', nullable: true },
		fields: {
			type: 'array',
			minItems: 0,
			maxItems: 16,
			items: {
				type: 'object',
				properties: {
					name: fieldNameSchema,
					value: fieldValueSchema,
				},
				required: ['name', 'value'],
			},
		},
		isLocked: { type: 'boolean' },
		isExplorable: { type: 'boolean' },
		hideOnlineStatus: { type: 'boolean' },
		publicReactions: { type: 'boolean' },
		hideActivity: { type: 'boolean' },
		hideNoteFromOverview: { type: 'boolean' },
		hidePublicNotes: { type: 'boolean' },
		hideHomeNotes: { type: 'boolean' },
		hideLocalOnlyNotes: { type: 'boolean' },
		carefulBot: { type: 'boolean' },
		autoAcceptFollowed: { type: 'boolean' },
		autoRejectFollowRequest: { type: 'boolean' },
		autoFollowBack: { type: 'boolean' },
		autoFollowOnMove: { type: 'boolean' },
		outboxFilter: {
			type: 'object',
			properties: {
				public: { type: 'boolean' },
				public_non_ltl: { type: 'boolean' },
				home: { type: 'boolean' },
			},
			required: ['public', 'public_non_ltl', 'home'],
		},
		webFeedFilter: {
			type: 'object',
			properties: {
				disableRss: { type: 'boolean' },
				disableAtom: { type: 'boolean' },
				disableJson: { type: 'boolean' },
			},
			required: ['disableRss', 'disableAtom', 'disableJson'],
		},
		receiveSpecifiedNotesFrom: { type: 'string', enum: receiveSpecifiedNotesFromVisibilities },
		followApprovalLocalSeconds: { type: 'integer', nullable: true, minimum: 0, maximum: FOLLOW_APPROVAL_MAX_SECONDS },
		followApprovalRemoteSeconds: { type: 'integer', nullable: true, minimum: 0, maximum: FOLLOW_APPROVAL_MAX_SECONDS },
		noCrawle: { type: 'boolean' },
		preventAiLearning: { type: 'boolean' },
		requireSigninToViewContents: { type: 'boolean' },
		makeNotesFollowersOnlyBefore: { type: 'integer', nullable: true },
		makeNotesHiddenBefore: { type: 'integer', nullable: true },
		isBot: { type: 'boolean' },
		isCat: { type: 'boolean' },
		injectFeaturedNote: { type: 'boolean' },
		receiveAnnouncementEmail: { type: 'boolean' },
		alwaysMarkNsfw: { type: 'boolean' },
		autoSensitive: { type: 'boolean' },
		followingVisibility: { type: 'string', enum: ['public', 'followers', 'private'] },
		followersVisibility: { type: 'string', enum: ['public', 'followers', 'private'] },
		chatScope: { type: 'string', enum: ['everyone', 'followers', 'following', 'mutual', 'none'] },
		pinnedPageId: { type: 'string', format: 'misskey:id', nullable: true },
		mutedWords: muteWords,
		hardMutedWords: muteWords,
		mutedInstances: { type: 'array', items: {
			type: 'string',
		} },
		blockedInstances: { type: 'array', maxItems: 1000, items: {
			type: 'string',
		} },
		notificationRecieveConfig: {
			type: 'object',
			nullable: false,
			properties: {
				note: notificationRecieveConfig,
				follow: notificationRecieveConfig,
				unfollow: notificationRecieveConfig,
				mention: notificationRecieveConfig,
				reply: notificationRecieveConfig,
				renote: notificationRecieveConfig,
				quote: notificationRecieveConfig,
				reaction: notificationRecieveConfig,
				pollEnded: notificationRecieveConfig,
				scheduledNotePosted: notificationRecieveConfig,
				scheduledNotePostFailed: notificationRecieveConfig,
				receiveFollowRequest: notificationRecieveConfig,
				followRequestAccepted: notificationRecieveConfig,
				followRequestRejected: notificationRecieveConfig,
				blocked: notificationRecieveConfig,
				unblocked: notificationRecieveConfig,
				roleAssigned: notificationRecieveConfig,
				chatRoomInvitationReceived: notificationRecieveConfig,
				achievementEarned: notificationRecieveConfig,
				app: notificationRecieveConfig,
				test: notificationRecieveConfig,
			},
		},
		emailNotificationTypes: { type: 'array', items: {
			type: 'string',
		} },
		alsoKnownAs: {
			type: 'array',
			maxItems: 10,
			uniqueItems: true,
			items: { type: 'string' },
		},
	},
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.meta)
		private instanceMeta: MiMeta,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		@Inject(DI.driveFilesRepository)
		private driveFilesRepository: DriveFilesRepository,

		@Inject(DI.pagesRepository)
		private pagesRepository: PagesRepository,

		@Inject(DI.userListsRepository)
		private userListsRepository: UserListsRepository,

		private userEntityService: UserEntityService,
		private driveFileEntityService: DriveFileEntityService,
		private globalEventService: GlobalEventService,
		private userFollowingService: UserFollowingService,
		private accountUpdateService: AccountUpdateService,
		private remoteUserResolveService: RemoteUserResolveService,
		private apiLoggerService: ApiLoggerService,
		private hashtagService: HashtagService,
		private roleService: RoleService,
		private cacheService: CacheService,
		private httpRequestService: HttpRequestService,
		private avatarDecorationService: AvatarDecorationService,
		private utilityService: UtilityService,
	) {
		super(meta, paramDef, async (ps, _user, token) => {
			const user = await this.usersRepository.findOneByOrFail({ id: _user.id }) as MiLocalUser;
			const isSecure = token == null;

			const updates = {} as Partial<MiUser>;
			const profileUpdates = {} as Partial<MiUserProfile>;

			const profile = await this.userProfilesRepository.findOneByOrFail({ userId: user.id });
			let policies: RolePolicies | null = null;

			if (ps.name !== undefined) {
				if (ps.name === null) {
					updates.name = null;
				} else {
					const trimmedName = ps.name.trim();
					updates.name = trimmedName === '' ? null : trimmedName;
				}
			}
			if (ps.description !== undefined) profileUpdates.description = ps.description;
			if (ps.followedMessage !== undefined) profileUpdates.followedMessage = ps.followedMessage;
			if (ps.lang !== undefined) profileUpdates.lang = ps.lang;
			if (ps.location !== undefined) profileUpdates.location = ps.location;
			if (ps.birthday !== undefined) profileUpdates.birthday = ps.birthday;
			if (ps.listenbrainz !== undefined) profileUpdates.listenbrainz = ps.listenbrainz;
			if (ps.followingVisibility !== undefined) profileUpdates.followingVisibility = ps.followingVisibility;
			if (ps.followersVisibility !== undefined) profileUpdates.followersVisibility = ps.followersVisibility;
			if (ps.chatScope !== undefined) updates.chatScope = ps.chatScope;

			function checkMuteWordCount(mutedWords: (string[] | string)[], limit: number) {
				const count = (arr: (string[] | string)[]) => {
					let length = 0;
					for (const item of arr) {
						if (typeof item === 'string') {
							length += item.length;
						} else if (Array.isArray(item)) {
							for (const subItem of item) {
								length += subItem.length;
							}
						}
					}
					return length;
				};
				const length = count(mutedWords);
				if (length > limit) {
					throw new ApiError(meta.errors.tooManyMutedWords);
				}
			}

			function validateMuteWordRegex(mutedWords: (string[] | string)[]) {
				for (const mutedWord of mutedWords) {
					if (typeof mutedWord !== 'string') continue;

					const regexp = mutedWord.match(/^\/(.+)\/(.*)$/);
					if (!regexp) throw new ApiError(meta.errors.invalidRegexp);

					try {
						new RE2(regexp[1], regexp[2]);
					} catch (_) {
						throw new ApiError(meta.errors.invalidRegexp);
					}
				}
			}

			const normalizeInstanceHosts = (hosts: string[]): string[] => {
				const normalized = new Set<string>();

				for (const value of hosts) {
					const input = value.trim().toLowerCase().replace(/\.$/, '');
					if (input.length === 0) continue;
					if (/[\\/?#]/.test(input)) {
						throw new ApiError(meta.errors.invalidInstanceHost);
					}

					const host = this.utilityService.toPuny(input);
					if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/.test(host)) {
						throw new ApiError(meta.errors.invalidInstanceHost);
					}
					if (this.utilityService.isSelfHost(host)) {
						throw new ApiError(meta.errors.cannotBlockLocalInstance);
					}

					normalized.add(host);
				}

				return [...normalized];
			};

			if (ps.mutedWords !== undefined) {
				policies ??= await this.roleService.getUserPolicies(user.id);
				checkMuteWordCount(ps.mutedWords, policies.wordMuteLimit);
				validateMuteWordRegex(ps.mutedWords);

				profileUpdates.mutedWords = ps.mutedWords;
				profileUpdates.enableWordMute = ps.mutedWords.length > 0;
			}
			if (ps.hardMutedWords !== undefined) {
				policies ??= await this.roleService.getUserPolicies(user.id);
				checkMuteWordCount(ps.hardMutedWords, policies.wordMuteLimit);
				validateMuteWordRegex(ps.hardMutedWords);
				profileUpdates.hardMutedWords = ps.hardMutedWords;
			}
			if (ps.mutedInstances !== undefined) profileUpdates.mutedInstances = ps.mutedInstances;
			if (ps.blockedInstances !== undefined) profileUpdates.blockedInstances = normalizeInstanceHosts(ps.blockedInstances);
			if (ps.notificationRecieveConfig !== undefined) {
				// リスト指定の通知受信設定は自分のリストだけ参照できるようにする。
				// 他人の非公開リストを指定すると、通知の有無からメンバー是否を推測できる (IDOR)。
				// ただし同じ通知種別で保存済みのリスト参照は検証しない。
				// 参照先のリストが後から削除されても設定の更新ができなくなるのを防ぐため。
				// 種別が違えば検証対象にするので、検証導入前に紛れ込んだ他人のリストを
				// 別の通知種別へ拡散させることはできない。
				const existingRefs = new Set<string>();
				for (const [type, config] of Object.entries(profile.notificationRecieveConfig ?? {})) {
					if (config != null && typeof config === 'object' && 'type' in config && config.type === 'list' && 'userListId' in config && typeof (config as { userListId?: unknown }).userListId === 'string') {
						existingRefs.add(`${type}:${(config as { userListId: string }).userListId}`);
					}
				}
				const listIds = new Set<string>();
				for (const [type, config] of Object.entries(ps.notificationRecieveConfig)) {
					if (config != null && typeof config === 'object' && 'type' in config && config.type === 'list' && 'userListId' in config && typeof config.userListId === 'string') {
						if (!existingRefs.has(`${type}:${config.userListId}`)) {
							listIds.add(config.userListId);
						}
					}
				}
				for (const listId of listIds) {
					const list = await this.userListsRepository.findOneBy({ id: listId, userId: user.id });
					if (list == null) {
						throw new ApiError(meta.errors.noSuchUserList);
					}
				}
				profileUpdates.notificationRecieveConfig = ps.notificationRecieveConfig;
			}
			if (typeof ps.isLocked === 'boolean') updates.isLocked = ps.isLocked;
			if (typeof ps.isExplorable === 'boolean') updates.isExplorable = ps.isExplorable;
			if (typeof ps.hideOnlineStatus === 'boolean') updates.hideOnlineStatus = ps.hideOnlineStatus;
			if (typeof ps.publicReactions === 'boolean') profileUpdates.publicReactions = ps.publicReactions;
			if (typeof ps.hideActivity === 'boolean') profileUpdates.hideActivity = ps.hideActivity;
			if (typeof ps.hideNoteFromOverview === 'boolean') profileUpdates.hideNoteFromOverview = ps.hideNoteFromOverview;
			if (typeof ps.hidePublicNotes === 'boolean') profileUpdates.hidePublicNotes = ps.hidePublicNotes;
			if (typeof ps.hideHomeNotes === 'boolean') profileUpdates.hideHomeNotes = ps.hideHomeNotes;
			if (typeof ps.hideLocalOnlyNotes === 'boolean') profileUpdates.hideLocalOnlyNotes = ps.hideLocalOnlyNotes;
			if (typeof ps.isBot === 'boolean') updates.isBot = ps.isBot;
			if (typeof ps.carefulBot === 'boolean') profileUpdates.carefulBot = ps.carefulBot;
			if (typeof ps.autoAcceptFollowed === 'boolean') profileUpdates.autoAcceptFollowed = ps.autoAcceptFollowed;
			if (typeof ps.autoRejectFollowRequest === 'boolean') profileUpdates.autoRejectFollowRequest = ps.autoRejectFollowRequest;
			if (typeof ps.autoFollowBack === 'boolean') profileUpdates.autoFollowBack = ps.autoFollowBack;
			if (typeof ps.autoFollowOnMove === 'boolean') profileUpdates.autoFollowOnMove = ps.autoFollowOnMove;
			if (ps.outboxFilter) {
				const { public: publicFilter, public_non_ltl, home } = ps.outboxFilter;
				profileUpdates.outboxFilter = { public: publicFilter, public_non_ltl, home };
			}
			if (ps.webFeedFilter) {
				const { disableRss, disableAtom, disableJson } = ps.webFeedFilter;
				profileUpdates.webFeedFilter = { disableRss, disableAtom, disableJson };
			}
			if (typeof ps.receiveSpecifiedNotesFrom === 'string') profileUpdates.receiveSpecifiedNotesFrom = ps.receiveSpecifiedNotesFrom;
			if (ps.followApprovalLocalSeconds !== undefined) profileUpdates.followApprovalLocalSeconds = ps.followApprovalLocalSeconds;
			if (ps.followApprovalRemoteSeconds !== undefined) profileUpdates.followApprovalRemoteSeconds = ps.followApprovalRemoteSeconds;
			if (typeof ps.noCrawle === 'boolean') profileUpdates.noCrawle = ps.noCrawle;
			if (typeof ps.preventAiLearning === 'boolean') profileUpdates.preventAiLearning = ps.preventAiLearning;
			if (typeof ps.requireSigninToViewContents === 'boolean') updates.requireSigninToViewContents = ps.requireSigninToViewContents;
			if ((typeof ps.makeNotesFollowersOnlyBefore === 'number') || (ps.makeNotesFollowersOnlyBefore === null)) updates.makeNotesFollowersOnlyBefore = ps.makeNotesFollowersOnlyBefore;
			if ((typeof ps.makeNotesHiddenBefore === 'number') || (ps.makeNotesHiddenBefore === null)) updates.makeNotesHiddenBefore = ps.makeNotesHiddenBefore;
			if (typeof ps.isCat === 'boolean') updates.isCat = ps.isCat;
			if (typeof ps.injectFeaturedNote === 'boolean') profileUpdates.injectFeaturedNote = ps.injectFeaturedNote;
			if (typeof ps.receiveAnnouncementEmail === 'boolean') profileUpdates.receiveAnnouncementEmail = ps.receiveAnnouncementEmail;
			if (typeof ps.alwaysMarkNsfw === 'boolean') {
				policies ??= await this.roleService.getUserPolicies(user.id);
				if (policies.alwaysMarkNsfw) throw new ApiError(meta.errors.restrictedByRole);
				profileUpdates.alwaysMarkNsfw = ps.alwaysMarkNsfw;
			}
			if (typeof ps.autoSensitive === 'boolean') profileUpdates.autoSensitive = ps.autoSensitive;
			if (ps.emailNotificationTypes !== undefined) profileUpdates.emailNotificationTypes = ps.emailNotificationTypes;

			if (ps.avatarId !== undefined) {
				policies ??= await this.roleService.getUserPolicies(user.id);
				if (policies.forceMonoIcon) throw new ApiError(meta.errors.monoIconEnforced);
			}

			if (ps.avatarId) {
				policies ??= await this.roleService.getUserPolicies(user.id);
				if (!policies.canUpdateBioMedia) throw new ApiError(meta.errors.restrictedByRole);

				const avatar = await this.driveFilesRepository.findOneBy({ id: ps.avatarId });

				if (avatar == null || avatar.userId !== user.id) throw new ApiError(meta.errors.noSuchAvatar);
				if (!avatar.type.startsWith('image/')) throw new ApiError(meta.errors.avatarNotAnImage);
				if (avatar.isSensitive) throw new ApiError(meta.errors.avatarIsSensitive);

				updates.avatarId = avatar.id;
				updates.avatarUrl = this.driveFileEntityService.getPublicUrl(avatar, 'avatar');
				updates.avatarBlurhash = avatar.blurhash;
			} else if (ps.avatarId === null) {
				updates.avatarId = null;
				updates.avatarUrl = null;
				updates.avatarBlurhash = null;
			}

			if (ps.bannerId) {
				policies ??= await this.roleService.getUserPolicies(user.id);
				if (!policies.canUpdateBioMedia) throw new ApiError(meta.errors.restrictedByRole);

				const banner = await this.driveFilesRepository.findOneBy({ id: ps.bannerId });

				if (banner == null || banner.userId !== user.id) throw new ApiError(meta.errors.noSuchBanner);
				if (!banner.type.startsWith('image/')) throw new ApiError(meta.errors.bannerNotAnImage);
				if (banner.isSensitive) throw new ApiError(meta.errors.bannerIsSensitive);

				updates.bannerId = banner.id;
				updates.bannerUrl = this.driveFileEntityService.getPublicUrl(banner);
				updates.bannerBlurhash = banner.blurhash;
			} else if (ps.bannerId === null) {
				updates.bannerId = null;
				updates.bannerUrl = null;
				updates.bannerBlurhash = null;
			}

			if (ps.avatarDecorations) {
				const decorationPolicies = policies ??= await this.roleService.getUserPolicies(user.id);
				const decorations = await this.avatarDecorationService.getAll(true);
				const myRoles = await this.roleService.getUserRoles(user.id);
				const allRoles = await this.roleService.getRoles();
				const decorationIds = decorations
					.filter(d => d.roleIdsThatCanBeUsedThisDecoration.filter(roleId => allRoles.some(r => r.id === roleId)).length === 0 || myRoles.some(r => d.roleIdsThatCanBeUsedThisDecoration.includes(r.id)))
					.filter(d => decorationPolicies.canUseRemoteIconDecorations || !isImportedAvatarDecoration(d))
					.map(d => d.id);

				if (ps.avatarDecorations.length > decorationPolicies.avatarDecorationLimit) throw new ApiError(meta.errors.restrictedByRole);

				updates.avatarDecorations = ps.avatarDecorations.filter(d => decorationIds.includes(d.id)).map(d => ({
					id: d.id,
					angle: d.angle ?? 0,
					flipH: d.flipH ?? false,
					offsetX: d.offsetX ?? 0,
					offsetY: d.offsetY ?? 0,
					showBehind: d.showBehind ?? false,
				}));
			}

			if (ps.pinnedPageId) {
				const page = await this.pagesRepository.findOneBy({ id: ps.pinnedPageId });

				if (page == null || page.userId !== user.id) throw new ApiError(meta.errors.noSuchPage);

				profileUpdates.pinnedPageId = page.id;
			} else if (ps.pinnedPageId === null) {
				profileUpdates.pinnedPageId = null;
			}

			if (ps.fields) {
				profileUpdates.fields = ps.fields
					.filter(x => typeof x.name === 'string' && x.name.trim() !== '' && typeof x.value === 'string' && x.value.trim() !== '')
					.map(x => {
						return { name: x.name.trim(), value: x.value.trim() };
					});
			}

			if (ps.alsoKnownAs) {
				if (_user.movedToUri) {
					throw new ApiError({
						message: 'You have moved your account.',
						code: 'YOUR_ACCOUNT_MOVED',
						id: '56f20ec9-fd06-4fa5-841b-edd6d7d4fa31',
						httpStatusCode: 403,
					});
				}

				// Parse user's input into the old account
				const newAlsoKnownAs = new Set<string>();
				for (const line of ps.alsoKnownAs) {
					if (!line) throw new ApiError(meta.errors.noSuchUser);
					const { username, host } = Acct.parse(line);

					// Retrieve the old account
					const knownAs = await this.remoteUserResolveService.resolveUser(username, host).catch((e) => {
						this.apiLoggerService.logger.warn(`failed to resolve dstination user: ${e}`);
						throw new ApiError(meta.errors.noSuchUser);
					});
					if (knownAs.id === _user.id) throw new ApiError(meta.errors.forbiddenToSetYourself);

					const toUrl = this.userEntityService.getUserUri(knownAs);
					if (!toUrl) throw new ApiError(meta.errors.uriNull);

					newAlsoKnownAs.add(toUrl);
				}

				updates.alsoKnownAs = newAlsoKnownAs.size > 0 ? Array.from(newAlsoKnownAs) : null;
			}

			//#region emojis/tags

			let tags = [] as string[];

			const newName = updates.name === undefined ? user.name : updates.name;
			const newDescription = profileUpdates.description === undefined ? profile.description : profileUpdates.description;
			const newFields = profileUpdates.fields === undefined ? profile.fields : profileUpdates.fields;
			const newFollowedMessage = profileUpdates.followedMessage === undefined ? profile.followedMessage : profileUpdates.followedMessage;

			if (newName != null) {
				let hasProhibitedWords = false;
				if (!await this.roleService.isModerator(user)) {
					hasProhibitedWords = this.utilityService.isKeyWordIncluded(newName, this.instanceMeta.prohibitedWordsForNameOfUser);
				}
				if (hasProhibitedWords) {
					throw new ApiError(meta.errors.nameContainsProhibitedWords);
				}
			}

			if (newDescription != null) {
				const tokens = mfm.parse(newDescription);
				tags = extractHashtags(tokens).map(tag => normalizeTag(tag)).splice(0, 32);
			}

			// admin/update-user-name と同じ規則で集め、upstream と同じ上限で切り詰める
			updates.emojis = [...new Set(collectProfileEmojis({ name: newName, description: newDescription, fields: newFields, followedMessage: newFollowedMessage }))].slice(0, MAX_USER_EMOJIS);
			updates.tags = tags;

			// ハッシュタグ更新
			this.hashtagService.updateUsertags(user, tags);
			//#endregion

			if (Object.keys(updates).length > 0) {
				await this.usersRepository.update(user.id, updates);
				this.globalEventService.publishInternalEvent('localUserUpdated', { id: user.id });
			}

			await this.userProfilesRepository.update(user.id, {
				...profileUpdates,
				verifiedLinks: [],
			});

			const iObj = await this.userEntityService.pack(user.id, user, {
				schema: 'MeDetailed',
				includeSecrets: isSecure,
			});

			const updatedProfile = await this.userProfilesRepository.findOneByOrFail({ userId: user.id });

			this.cacheService.userProfileCache.set(user.id, updatedProfile);

			// Publish meUpdated event
			this.globalEventService.publishMainStream(user.id, 'meUpdated', iObj);

			// 鍵垢を解除したとき、期間による承認条件も考慮してフォローリクエストを承認
			if (user.isLocked && ps.isLocked === false) {
				await this.userFollowingService.acceptAllFollowRequests(user);
			}

			// フォロワーにUpdateを配信
			this.accountUpdateService.publishToFollowers(user.id);

			const urls = updatedProfile.fields.filter(x => x.value.startsWith('https://'));
			for (const url of urls) {
				this.verifyLink(url.value, user);
			}

			return iObj;
		});
	}

	private async verifyLink(url: string, user: MiLocalUser) {
		if (!URL.canParse(url)) return;

		try {
			const res = await this.httpRequestService.send(url, {
				method: 'GET',
				headers: {
					Accept: 'text/html, */*',
				},
				timeout: 5000,
			});

			const myLink = `${this.config.url}/@${user.username}`;

			// 所有確認の根拠にするので、途中で打ち切らずに最後まで読めたページだけを対象にする
			// (途中切断・サイズ超過・深すぎるネストは throw される)
			const doc = await parseUntrustedHtmlStream(res.body ?? []);

			// a は rel="me" が無くてもよく、link は rel="me" が必要
			const verified = findOne(el =>
				el.attribs.href === myLink &&
				(el.name === 'a' || (el.name === 'link' && el.attribs.rel?.split(/\s+/).includes('me') === true)),
			doc) != null;

			if (verified) {
				await this.userProfilesRepository.createQueryBuilder('profile').update()
					.where('userId = :userId', { userId: user.id })
					.set({
						verifiedLinks: () => 'array_append("verifiedLinks", :url)',
					})
					.setParameter('url', url)
					.execute();
			}
		} catch (_) {
			// なにもしない
		}
	}
}
