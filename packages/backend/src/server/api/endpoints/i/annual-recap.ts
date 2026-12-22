/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import ms from 'ms';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import type { AnnualRecapsRepository, DriveFilesRepository, MiDriveFile, MiNote, NotesRepository, UserProfilesRepository } from '@/models/_.js';
import type { Packed } from '@/misc/json-schema.js';
import { MiAnnualRecap } from '@/models/AnnualRecap.js';
import { MiNoteReaction } from '@/models/NoteReaction.js';
import { AnnualRecapImageService } from '@/core/AnnualRecapImageService.js';
import { IdService } from '@/core/IdService.js';
import { QueryService } from '@/core/QueryService.js';
import { DriveService } from '@/core/DriveService.js';
import { DriveFileEntityService } from '@/core/entities/DriveFileEntityService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { ReactionsBufferingService } from '@/core/ReactionsBufferingService.js';
import { SystemDriveFileService } from '@/core/SystemDriveFileService.js';
import { normalizeDeliveryTargets } from '@/misc/delivery-targets.js';
import { secureRndstr } from '@/misc/secure-rndstr.js';
import type { DeliveryTargets } from '@/misc/delivery-targets.js';
import { shouldHideNoteByTime } from '@/misc/should-hide-note-by-time.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';

const integerSchema = {
	type: 'integer',
	optional: false,
	nullable: false,
} as const;

const rankingSchema = {
	type: 'object',
	optional: false,
	nullable: false,
	properties: {
		name: { type: 'string', optional: false, nullable: false },
		count: integerSchema,
	},
} as const;

const noteSchema = {
	type: 'object',
	optional: false,
	nullable: true,
	ref: 'Note',
} as const;

const busiestDaySchema = {
	type: 'object',
	optional: false,
	nullable: true,
	properties: {
		month: integerSchema,
		day: integerSchema,
		count: integerSchema,
	},
} as const;

const imageSchema = {
	type: 'object',
	optional: false,
	nullable: true,
	properties: {
		file: {
			type: 'object',
			optional: true,
			nullable: false,
			ref: 'DriveFile',
		},
		generatedAt: { type: 'string', format: 'date-time', optional: false, nullable: false },
		timeZone: { type: 'string', optional: false, nullable: false },
		downloadUrl: { type: 'string', optional: true, nullable: false },
		previewDataUrl: { type: 'string', optional: true, nullable: false },
		previewHash: { type: 'string', optional: true, nullable: false },
		stale: { type: 'boolean', optional: false, nullable: false },
	},
} as const;

type Ranking = {
	name: string;
	count: number;
};

type AnnualRecapPayload = {
	version: 4;
	notesCount: number;
	activeDays: number;
	longestStreak: number;
	months: number[];
	minutesOfYear: Record<string, number>;
	tag: Ranking | null;
	reactions: Ranking[];
	receivedReactions: Ranking[];
	totalReceivedReactions: number;
	busiestDay: {
		month: number;
		day: number;
		count: number;
	} | null;
	mostRenoted: {
		noteId: string;
		count: number;
	} | null;
	mostReacted: {
		noteId: string;
		count: number;
		reactions: Record<string, number>;
	} | null;
	mostReplied: {
		noteId: string;
		count: number;
	} | null;
};

function isAnnualRecapPayload(payload: unknown): payload is AnnualRecapPayload {
	return payload != null && typeof payload === 'object' && (payload as { version?: unknown }).version === 4;
}

function stableStringify(value: unknown): string {
	if (Array.isArray(value)) {
		return `[${value.map(item => stableStringify(item)).join(',')}]`;
	}
	if (value != null && typeof value === 'object') {
		return `{${Object.entries(value as Record<string, unknown>)
			.filter(([, entry]) => entry !== undefined)
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`)
			.join(',')}}`;
	}
	return JSON.stringify(value) ?? 'null';
}

function imageStatsHash(stats: unknown): string {
	return createHash('sha256').update(stableStringify(stats)).digest('hex');
}

function normalizeTimeZone(value: string | undefined): string {
	if (value == null || value === '') return 'UTC';
	try {
		new Intl.DateTimeFormat('en-US', { timeZone: value });
		return value;
	} catch {
		return 'UTC';
	}
}

export const meta = {
	tags: ['account'],
	secure: true,
	requireCredential: true,
	limit: {
		duration: ms('1hour'),
		max: 30,
	},
	description: 'Get a shareable summary of the authenticated user\'s activity in the current calendar year.',

	errors: {
		generationInProgress: {
			message: 'Annual recap generation is already in progress.',
			code: 'ANNUAL_RECAP_GENERATION_IN_PROGRESS',
			id: '72d43e92-7a90-478a-85bb-15e844b249a5',
			httpStatusCode: 409,
		},
		imageGenerationInProgress: {
			message: 'Annual recap image generation is already in progress.',
			code: 'ANNUAL_RECAP_IMAGE_GENERATION_IN_PROGRESS',
			id: 'df385ee6-4bf2-40e2-9e1b-1e84b6a2c6b7',
			httpStatusCode: 409,
		},
		imageGenerationFailed: {
			message: 'Annual recap image generation failed.',
			code: 'ANNUAL_RECAP_IMAGE_GENERATION_FAILED',
			id: '998e6337-3695-4a93-9e18-e9b678e8a10c',
			httpStatusCode: 500,
			kind: 'server',
		},
		imagePreviewOutdated: {
			message: 'Annual recap image preview is outdated.',
			code: 'ANNUAL_RECAP_IMAGE_PREVIEW_OUTDATED',
			id: 'e734532a-a6c6-4711-b1e2-7ce57768b78a',
			httpStatusCode: 409,
		},
		noAnnualRecapActivity: {
			message: 'No annual recap activity is available.',
			code: 'NO_ANNUAL_RECAP_ACTIVITY',
			id: 'a1b444a3-3e7a-4640-a2ea-88362fcc55a4',
			httpStatusCode: 400,
		},
	},

	res: {
		type: 'object',
		optional: false,
		nullable: false,
		properties: {
			available: { type: 'boolean', optional: false, nullable: false },
			asOf: { type: 'string', format: 'date-time', optional: false, nullable: false },
			stats: {
				type: 'object',
				optional: false,
				nullable: true,
				properties: {
					notesCount: integerSchema,
					activeDays: integerSchema,
					longestStreak: integerSchema,
					months: {
						type: 'array',
						optional: false,
						nullable: false,
						items: integerSchema,
					},
					hourlyPosts: {
						type: 'array',
						optional: false,
						nullable: false,
						minItems: 24,
						maxItems: 24,
						items: integerSchema,
					},
					tag: {
						...rankingSchema,
						nullable: true,
					},
					reactions: {
						type: 'array',
						optional: false,
						nullable: false,
						items: rankingSchema,
					},
					receivedReactions: {
						type: 'array',
						optional: false,
						nullable: false,
						items: rankingSchema,
					},
					totalReceivedReactions: integerSchema,
					busiestDay: busiestDaySchema,
					mostRenoted: noteSchema,
					mostReacted: noteSchema,
					mostReplied: noteSchema,
				},
			},
			image: imageSchema,
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		statusOnly: { type: 'boolean', default: false },
		includeFollowers: { type: 'boolean', default: false },
		regenerate: { type: 'boolean', default: false },
		generateImage: { type: 'boolean', default: false },
		regenerateImage: { type: 'boolean', default: false },
		commitImage: { type: 'boolean', default: false },
		previewHash: { type: 'string', maxLength: 64 },
		timeZone: { type: 'string', maxLength: 64 },
	},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,

		@Inject(DI.annualRecapsRepository)
		private annualRecapsRepository: AnnualRecapsRepository,

		@Inject(DI.driveFilesRepository)
		private driveFilesRepository: DriveFilesRepository,

		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		@Inject(DI.redis)
		private redisClient: Redis.Redis,

		private annualRecapImageService: AnnualRecapImageService,
		private driveService: DriveService,
		private systemDriveFileService: SystemDriveFileService,
		private driveFileEntityService: DriveFileEntityService,
		private idService: IdService,
		private queryService: QueryService,
		private noteEntityService: NoteEntityService,
		private reactionsBufferingService: ReactionsBufferingService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const now = new Date();
			const nowTime = now.getTime();
			const available = now.getUTCMonth() === 11 && now.getUTCDate() >= 10;

			if (!available || ps.statusOnly) {
				return { available, asOf: now.toISOString(), stats: null, image: null };
			}

			const year = now.getUTCFullYear();
			const includeFollowers = ps.includeFollowers === true;
			const regenerate = ps.regenerate === true;
			const timeZone = normalizeTimeZone(ps.timeZone);
			const yearStart = Date.UTC(year, 0, 1);
			const upperTime = this.idService.isSecondPrecision()
				? Math.floor(nowTime / 1000) * 1000 + 1000
				: nowTime + 1;
			const lowerId = this.idService.genMinimum(yearStart);
			const upperId = this.idService.genMinimum(upperTime);
			const yearCondition = (alias: string) => `${alias}.id >= :recapLowerId AND ${alias}.id < :recapUpperId`;
			const yearParams = { recapLowerId: lowerId, recapUpperId: upperId };

			const alignMinimumVisibleTime = (time: number) => {
				const clamped = Math.max(0, time);
				return this.idService.isSecondPrecision() ? Math.ceil(clamped / 1000) * 1000 : clamped;
			};
			const minimumVisibleTime = (value: number | null | undefined) => {
				if (value == null) return null;
				// shouldHideNoteByTime と同じく、境界ちょうどの投稿は隠す。正値は絶対秒、負値は相対秒。
				const minimum = value <= 0 ? nowTime + value * 1000 + 1 : value * 1000 + 1;
				return alignMinimumVisibleTime(minimum);
			};
			const countableStart = Math.max(yearStart, minimumVisibleTime(me.makeNotesHiddenBefore) ?? 0);
			const publicStart = Math.max(yearStart, minimumVisibleTime(me.makeNotesFollowersOnlyBefore) ?? 0);
			const countableLowerId = this.idService.genMinimum(countableStart);
			const publicLowerId = this.idService.genMinimum(publicStart);

			const shareableNotes = () => this.notesRepository.createQueryBuilder('note')
				.innerJoin('note.user', 'user')
				.leftJoin('note.channel', 'channel')
				.where('user.isSuspended = FALSE')
				.andWhere(`jsonb_typeof(note."deliveryTargets"->'hosts') IS DISTINCT FROM 'array'`)
				.andWhere('(note.channelId IS NULL OR (channel.isSensitive = FALSE AND channel.allowRenoteToExternal = TRUE))');

			const countableNotesQuery = () => shareableNotes()
				.andWhere('note.userId = :userId', { userId: me.id })
				.andWhere(yearCondition('note'), { ...yearParams, recapLowerId: countableLowerId })
				.andWhere("note.visibility IN ('public', 'public_non_ltl', 'home', 'followers')")
				.andWhere('(note.renoteId IS NULL OR note.text IS NOT NULL OR note.cw IS NOT NULL OR note.replyId IS NOT NULL OR note.hasPoll OR cardinality(note.fileIds) > 0)');

			const highlightNotesQuery = () => {
				const query = countableNotesQuery();
				if (!includeFollowers) {
					query.andWhere("note.visibility IN ('public', 'public_non_ltl', 'home')")
						.andWhere('note.localOnly = FALSE')
						.andWhere('note.id >= :recapPublicLowerId', { recapPublicLowerId: publicLowerId });
				}
				return query;
			};

			const canEmbedNestedNote = async (packed: Packed<'Note'>) => {
				if (packed.isHidden) return false;
				if (packed.visibility === 'specified') return false;
				if (normalizeDeliveryTargets(packed.deliveryTargets as DeliveryTargets | null | undefined) != null) return false;
				if (shouldHideNoteByTime(packed.user.makeNotesHiddenBefore, packed.createdAt)) return false;
				if (packed.channel != null && (packed.channel.isSensitive || !packed.channel.allowRenoteToExternal)) return false;
				if (!['public', 'home'].includes(packed.visibility) || packed.localOnly) return false;

				// 画像は公開共有される前提なので、引用元は未ログイン閲覧と同じ条件まで落とす
				return !(await this.noteEntityService.shouldHideNote(packed, null));
			};

			const sanitizePackedNote = async (packed: Packed<'Note'>, seen = new Set<Packed<'Note'>>()) => {
				if (seen.has(packed)) return;
				seen.add(packed);

				packed.myReaction = undefined;
				packed.myReactions = undefined;
				packed.deliveryTargets = undefined;
				packed.deleteAt = undefined;
				packed.reply = undefined;
				if (packed.poll) {
					packed.poll.choices = packed.poll.choices.map(choice => ({ ...choice, isVoted: false }));
				}

				if (packed.renote) {
					const embedded = packed.renote;
					const canEmbed = await canEmbedNestedNote(embedded);
					await sanitizePackedNote(embedded, seen);
					embedded.renote = null;
					if (!canEmbed) {
						packed.renote = null;
					}
				}
			};

			const canShareHighlightNote = (packed: Packed<'Note'>) => {
				if (packed.isHidden) return false;
				if (packed.visibility === 'specified') return false;
				if (shouldHideNoteByTime(packed.user.makeNotesHiddenBefore, packed.createdAt)) return false;
				if (packed.channel != null && (packed.channel.isSensitive || !packed.channel.allowRenoteToExternal)) return false;
				if (!includeFollowers) {
					if (!['public', 'home'].includes(packed.visibility) || packed.localOnly) return false;
				}
				return true;
			};

			const packHighlight = async (
				candidate: MiNote | null,
				reactionOverride?: { reactions: Record<string, number> },
				countOverride?: { renoteCount?: number; repliesCount?: number },
			) => {
				if (candidate == null) return null;
				const source = countOverride == null && reactionOverride == null ? candidate : {
					...candidate,
					...countOverride,
					...(reactionOverride == null ? {} : { reactions: reactionOverride.reactions }),
				} as MiNote;

				if (reactionOverride == null) {
					const packed = await this.noteEntityService.pack(source, me, { detail: true });
					if (!canShareHighlightNote(packed)) return null;
					await sanitizePackedNote(packed);
					return packed;
				}

				const bufferedReactions = new Map<MiNote['id'], { deltas: Record<string, number>; pairs: ([string, string])[] }>();
				bufferedReactions.set(candidate.id, { deltas: {}, pairs: [] });
				for (const noteId of new Set([candidate.replyId, candidate.renoteId].filter((id): id is string => id != null))) {
					bufferedReactions.set(noteId, await this.reactionsBufferingService.get(noteId));
				}
				const packed = await this.noteEntityService.pack(source, me, {
					detail: true,
					_hint_: { bufferedReactions },
				});
				if (!canShareHighlightNote(packed)) return null;
				await sanitizePackedNote(packed);
				return packed;
			};

			const materializePayload = async (payload: AnnualRecapPayload) => {
				const mostRenotedCandidate = payload.mostRenoted == null ? null : await this.notesRepository.findOneBy({ id: payload.mostRenoted.noteId });
				const mostReactedCandidate = payload.mostReacted == null ? null : await this.notesRepository.findOneBy({ id: payload.mostReacted.noteId });
				const mostRepliedCandidate = payload.mostReplied == null ? null : await this.notesRepository.findOneBy({ id: payload.mostReplied.noteId });
				const hourFormatter = new Intl.DateTimeFormat('en-US', {
					timeZone,
					hour: '2-digit',
					hourCycle: 'h23',
				});
				const hourlyPosts = Array<number>(24).fill(0);
				for (const [minuteIndex, count] of Object.entries(payload.minutesOfYear)) {
					const index = Number(minuteIndex);
					if (!Number.isInteger(index) || index < 0) continue;
					const hourTime = yearStart + index * 60000;
					const hour = Number(hourFormatter.formatToParts(hourTime).find(part => part.type === 'hour')?.value);
					if (Number.isInteger(hour) && hour >= 0 && hour < 24) {
						hourlyPosts[hour] += count;
					}
				}

				return {
					notesCount: payload.notesCount,
					activeDays: payload.activeDays,
					longestStreak: payload.longestStreak,
					months: payload.months,
					hourlyPosts,
					tag: payload.tag,
					reactions: payload.reactions,
					receivedReactions: payload.receivedReactions,
					totalReceivedReactions: payload.totalReceivedReactions,
					busiestDay: payload.busiestDay,
					mostRenoted: payload.mostRenoted == null ? null : await packHighlight(mostRenotedCandidate, undefined, { renoteCount: payload.mostRenoted.count }),
					mostReacted: payload.mostReacted == null ? null : await packHighlight(mostReactedCandidate, { reactions: payload.mostReacted.reactions }),
					mostReplied: payload.mostReplied == null ? null : await packHighlight(mostRepliedCandidate, undefined, { repliesCount: payload.mostReplied.count }),
				};
			};

			type MaterializedStats = Awaited<ReturnType<typeof materializePayload>>;

			const hashableHighlight = (note: Packed<'Note'> | null) => {
				if (note == null) return null;
				const canShowContent = note.cw == null;
				return {
					cw: note.cw,
					text: canShowContent ? note.text : null,
					renoteCount: note.renoteCount,
					reactionCount: note.reactionCount,
					repliesCount: note.repliesCount,
					user: {
						name: note.user.name,
						username: note.user.username,
						host: note.user.host,
						avatarUrl: note.user.avatarUrl,
					},
					files: canShowContent ? (note.files ?? []).map(file => ({
						type: file.type,
						isSensitive: file.isSensitive,
						thumbnailUrl: file.thumbnailUrl,
						url: file.url,
					})) : [],
					poll: !canShowContent || note.poll == null ? null : {
						choices: note.poll.choices.map(choice => ({
							text: choice.text,
							votes: choice.votes,
						})),
					},
					renote: !canShowContent || note.renote == null ? null : {
						cw: note.renote.cw,
						text: note.renote.cw == null ? note.renote.text : null,
						user: {
							name: note.renote.user.name,
							username: note.renote.user.username,
							host: note.renote.user.host,
						},
					},
				};
			};
			const hashableImageStats = (stats: MaterializedStats, lang: string | null) => ({
				account: {
					name: me.name,
					username: me.username,
					avatarUrl: me.avatarUrl,
				},
				lang,
				notesCount: stats.notesCount,
				activeDays: stats.activeDays,
				longestStreak: stats.longestStreak,
				months: stats.months,
				hourlyPosts: stats.hourlyPosts,
				tag: stats.tag,
				reactions: stats.reactions,
				receivedReactions: stats.receivedReactions,
				totalReceivedReactions: stats.totalReceivedReactions,
				busiestDay: stats.busiestDay,
				mostRenoted: hashableHighlight(stats.mostRenoted),
				mostReacted: hashableHighlight(stats.mostReacted),
				mostReplied: hashableHighlight(stats.mostReplied),
			});

			const imageDownloadUrl = (file: MiDriveFile) => {
				if (file.accessKey == null) return file.url;
				const key = file.accessKey.split('/').map(encodeURIComponent).join('/');
				return `${this.config.url}/files/download/recap/${key}`;
			};

			const imagePreviewHash = (statsHash: string) => createHash('sha256').update(`${statsHash}:${timeZone}`).digest('hex');

			const packImageArtifact = async (recap: MiAnnualRecap, currentImageStatsHash: string) => {
				if (recap.imageFileId == null || recap.imageGeneratedAt == null || recap.imageStatsGeneratedAt == null || recap.imageStatsHash == null || recap.imageTimeZone == null) return null;
				const file = await this.driveFilesRepository.findOneBy({ id: recap.imageFileId });
				if (file == null) return null;
				return {
					file: await this.driveFileEntityService.pack(file, { self: true }),
					generatedAt: recap.imageGeneratedAt.toISOString(),
					timeZone: recap.imageTimeZone,
					downloadUrl: imageDownloadUrl(file),
					stale: recap.imageStatsGeneratedAt.getTime() < recap.generatedAt.getTime() || recap.imageStatsHash !== currentImageStatsHash || recap.imageTimeZone !== timeZone,
				};
			};

			const validateImageGeneration = (stats: MaterializedStats) => {
				if (me.movedToUri) {
					throw new ApiError({
						message: 'You have moved your account.',
						code: 'YOUR_ACCOUNT_MOVED',
						id: '56f20ec9-fd06-4fa5-841b-edd6d7d4fa31',
						httpStatusCode: 403,
					});
				}
				if (stats.notesCount === 0 && stats.reactions.length === 0 && stats.totalReceivedReactions === 0) {
					throw new ApiError(meta.errors.noAnnualRecapActivity);
				}
			};

			const getAvatarInput = async () => {
				const avatarFile = me.avatarId == null ? null : await this.driveFilesRepository.findOneBy({ id: me.avatarId });
				return {
					avatarFileUrl: avatarFile == null ? null : (avatarFile.webpublicUrl ?? avatarFile.url),
					avatarFileId: avatarFile == null ? null : avatarFile.id,
				};
			};

			const withImageLock = async <T>(fn: () => Promise<T>): Promise<T> => {
				const imageLockKey = `annual-recap:image:${me.id}:${year}:${includeFollowers ? 1 : 0}`;
				const imageLockToken = secureRndstr(16);
				const imageLockTtl = ms('5minutes');
				const imageLock = await this.redisClient.set(imageLockKey, imageLockToken, 'PX', imageLockTtl, 'NX');
				if (imageLock == null) {
					throw new ApiError(meta.errors.imageGenerationInProgress);
				}
				const imageLockRenewal = setInterval(() => {
					this.redisClient.eval(
						'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("pexpire", KEYS[1], ARGV[2]) else return 0 end',
						1,
						imageLockKey,
						imageLockToken,
						imageLockTtl,
					).catch(() => {});
				}, ms('1minute'));
				imageLockRenewal.unref();

				try {
					return await fn();
				} finally {
					clearInterval(imageLockRenewal);
					await this.redisClient.eval(
						'if redis.call(\'get\', KEYS[1]) == ARGV[1] then return redis.call(\'del\', KEYS[1]) end return 0',
						1, imageLockKey, imageLockToken,
					).catch(() => undefined);
				}
			};

			const generateImageArtifact = async (recap: MiAnnualRecap, payload: AnnualRecapPayload, stats: MaterializedStats, currentImageStatsHash: string, lang: string | null) => {
				validateImageGeneration(stats);
				return await withImageLock(async () => {
					const avatarInput = await getAvatarInput();
					let file;
					try {
						file = await this.annualRecapImageService.generate({
							user: me,
							stats,
							year,
							includeFollowers,
							lang,
							...avatarInput,
						});
					} catch {
						throw new ApiError(meta.errors.imageGenerationFailed);
					}

					let fileRegistered = false;
					let fileDiscarded = false;
					const discardGeneratedFile = async () => {
						if (fileRegistered || fileDiscarded) return;
						fileDiscarded = true;
						// Driveへ作成済みのファイルは、登録失敗の判定後に別画面から添付・参照され得る。
						// 参照確認に失敗した場合も利用者データを消さないように残す。
						const [recapReferences, driveReferences] = await Promise.all([
							this.annualRecapsRepository.countBy({ imageFileId: file.id }).catch(() => 1),
							this.systemDriveFileService.isSystemFileReferenced(file).catch(() => true),
						]);
						if (recapReferences > 0 || driveReferences) return;
						await this.driveService.deleteFileSync(file, false, me).catch(() => undefined);
					};

					try {
						const [latestStats, latestProfile] = await Promise.all([
							materializePayload(payload),
							this.userProfilesRepository.findOneBy({ userId: me.id }),
						]);
						const latestImageStatsHash = imageStatsHash(hashableImageStats(latestStats, latestProfile?.lang ?? null));
						const imageGeneratedAt = new Date();
						let updated = false;
						try {
							const updateResult = await this.annualRecapsRepository.createQueryBuilder()
								.update(MiAnnualRecap)
								.set({
									imageFileId: file.id,
									imageGeneratedAt,
									imageStatsGeneratedAt: recap.generatedAt,
									imageStatsHash: currentImageStatsHash,
									imageTimeZone: timeZone,
								})
								.where('id = :id AND ("imageGeneratedAt" IS NULL OR "imageGeneratedAt" <= :imageGeneratedAt)', {
									id: recap.id,
									imageGeneratedAt,
								})
								.execute();
							updated = (updateResult.affected ?? 0) > 0;
						} catch {
							// UPDATEの成否が確定していない。読み取りレプリカの遅延で登録済みファイルを
							// 誤って削除しないよう、このファイルは残す。
							fileRegistered = true;
							await discardGeneratedFile();
							throw new ApiError(meta.errors.imageGenerationFailed);
						}

						if (!updated) {
							await discardGeneratedFile();
							const newerRecap = await this.annualRecapsRepository.findOneByOrFail({ id: recap.id });
							const newerArtifact = await packImageArtifact(newerRecap, currentImageStatsHash);
							if (newerArtifact != null) return newerArtifact;
							throw new ApiError(meta.errors.imageGenerationFailed);
						}
						fileRegistered = true;

						recap.imageFileId = file.id;
						recap.imageGeneratedAt = imageGeneratedAt;
						recap.imageStatsGeneratedAt = recap.generatedAt;
						recap.imageStatsHash = currentImageStatsHash;
						recap.imageTimeZone = timeZone;
						const currentRecap = await this.annualRecapsRepository.findOneByOrFail({ id: recap.id });
						return {
							file: await this.driveFileEntityService.pack(file, { self: true }),
							generatedAt: imageGeneratedAt.toISOString(),
							timeZone,
							downloadUrl: imageDownloadUrl(file),
							stale: currentRecap.generatedAt.getTime() > recap.generatedAt.getTime() || latestImageStatsHash !== currentImageStatsHash,
						};
					} catch (err) {
						await discardGeneratedFile();
						if (err instanceof ApiError) throw err;
						throw new ApiError(meta.errors.imageGenerationFailed);
					}
				});
			};

			const renderImagePreview = async (recap: MiAnnualRecap, payload: AnnualRecapPayload, stats: MaterializedStats, currentImageStatsHash: string, lang: string | null) => {
				validateImageGeneration(stats);
				return await withImageLock(async () => {
					const avatarInput = await getAvatarInput();
					let png: Buffer;
					try {
						png = await this.annualRecapImageService.render({
							user: me,
							stats,
							year,
							includeFollowers,
							lang,
							...avatarInput,
						});
					} catch {
						throw new ApiError(meta.errors.imageGenerationFailed);
					}
					const [latestStats, latestProfile] = await Promise.all([
						materializePayload(payload),
						this.userProfilesRepository.findOneBy({ userId: me.id }),
					]);
					const latestImageStatsHash = imageStatsHash(hashableImageStats(latestStats, latestProfile?.lang ?? null));
					const imageGeneratedAt = new Date();
					const currentRecap = await this.annualRecapsRepository.findOneByOrFail({ id: recap.id });
					return {
						generatedAt: imageGeneratedAt.toISOString(),
						timeZone,
						previewDataUrl: `data:image/png;base64,${png.toString('base64')}`,
						previewHash: imagePreviewHash(currentImageStatsHash),
						stale: currentRecap.generatedAt.getTime() > recap.generatedAt.getTime() || latestImageStatsHash !== currentImageStatsHash,
					};
				});
			};

			const resolveImageArtifact = async (recap: MiAnnualRecap, payload: AnnualRecapPayload, stats: MaterializedStats, currentImageStatsHash: string, lang: string | null) => {
				const existing = await packImageArtifact(recap, currentImageStatsHash);
				if (ps.commitImage === true) {
					// プレビュー確認後に集計内容が変わった画像を共有しないよう、プレビュー時のハッシュと照合する
					if (ps.previewHash != null && ps.previewHash !== imagePreviewHash(currentImageStatsHash)) {
						throw new ApiError(meta.errors.imagePreviewOutdated);
					}
					return await generateImageArtifact(recap, payload, stats, currentImageStatsHash, lang);
				}
				if (ps.generateImage !== true && ps.regenerateImage !== true) return existing;
				if (existing != null && !existing.stale && ps.regenerateImage !== true) return existing;
				return await renderImagePreview(recap, payload, stats, currentImageStatsHash, lang);
			};

			const trackReturnedRejection = <T>(promise: Promise<T>): Promise<T> => {
				promise.catch(() => undefined);
				return promise;
			};

			const createResponse = async (recap: MiAnnualRecap, payload: AnnualRecapPayload) => {
				const [stats, profile] = await Promise.all([
					materializePayload(payload),
					this.userProfilesRepository.findOneBy({ userId: me.id }),
				]);
				const lang = profile?.lang ?? null;
				const currentImageStatsHash = imageStatsHash(hashableImageStats(stats, lang));
				return {
					available,
					asOf: recap.generatedAt.toISOString(),
					stats,
					image: await resolveImageArtifact(recap, payload, stats, currentImageStatsHash, lang),
				};
			};

			const cached = await this.annualRecapsRepository.findOneBy({
				userId: me.id,
				year,
				includeFollowers,
			});
			const cachedPayload = cached != null && isAnnualRecapPayload(cached.payload) ? cached.payload : null;

			if (!regenerate && cachedPayload != null && cached != null) {
				return await createResponse(cached, cachedPayload);
			}

			const lockKey = `annual-recap:generate:${me.id}:${year}:${includeFollowers ? 1 : 0}`;
			const lockToken = secureRndstr(16);
			const lockTtl = ms('5minutes');
			const lock = await this.redisClient.set(lockKey, lockToken, 'PX', lockTtl, 'NX');
			if (lock == null) {
				throw new ApiError(meta.errors.generationInProgress);
			}
			const lockRenewal = setInterval(() => {
				this.redisClient.eval(
					'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("pexpire", KEYS[1], ARGV[2]) else return 0 end',
					1,
					lockKey,
					lockToken,
					lockTtl,
				).catch(() => {});
			}, ms('1minute'));
			lockRenewal.unref();

			try {
				const lockedCached = await this.annualRecapsRepository.findOneBy({
					userId: me.id,
					year,
					includeFollowers,
				});
				const lockedCachedPayload = lockedCached != null && isAnnualRecapPayload(lockedCached.payload) ? lockedCached.payload : null;
				if (!regenerate && lockedCached != null && lockedCachedPayload != null) {
					// finallyで統計ロックを解放してから画像生成へ進むよう、Promiseをawaitしない。
					// その間に失敗してもunhandled rejectionにならないよう、返すPromiseへ事前にrejection handlerを付ける。
					return trackReturnedRejection(createResponse(lockedCached, lockedCachedPayload));
				}

				const nextYearStart = Date.UTC(year + 1, 0, 1);
				const dayStartTimes: number[] = [];
				for (let time = yearStart; time < nextYearStart; time += 86400000) {
					dayStartTimes.push(time);
				}
				const noteIdRows = await countableNotesQuery()
					.select('note.id', 'id')
					.getRawMany<{ id: string }>();
				const dayCounts = Array<number>(dayStartTimes.length).fill(0);
				// 任意の分単位オフセットのタイムゾーンでも現地時間へ正確に変換できるよう、UTC1分単位で保持する
				const minutesOfYear: Record<string, number> = {};
				for (const row of noteIdRows) {
					const noteTime = this.idService.parse(row.id).date.getTime();
					const dayIndex = Math.floor((noteTime - yearStart) / 86400000);
					if (dayIndex >= 0 && dayIndex < dayCounts.length) {
						dayCounts[dayIndex] += 1;
					}
					const minuteIndex = Math.floor((noteTime - yearStart) / 60000);
					if (minuteIndex >= 0) {
						minutesOfYear[String(minuteIndex)] = (minutesOfYear[String(minuteIndex)] ?? 0) + 1;
					}
				}

				const months = Array<number>(12).fill(0);
				let notesCount = 0;
				let longestStreak = 0;
				let currentStreak = 0;
				let busiestDay: AnnualRecapPayload['busiestDay'] = null;
				for (const [index, count] of dayCounts.entries()) {
					notesCount += count;
					const dayStart = new Date(dayStartTimes[index]);
					months[dayStart.getUTCMonth()] += count;
					currentStreak = count > 0 ? currentStreak + 1 : 0;
					longestStreak = Math.max(longestStreak, currentStreak);
					if (count > 0 && (busiestDay == null || count > busiestDay.count)) {
						busiestDay = {
							month: dayStart.getUTCMonth() + 1,
							day: dayStart.getUTCDate(),
							count,
						};
					}
				}
				const activeDays = dayCounts.filter(count => count > 0).length;

				const [tagSourceSql, tagSourceParams] = highlightNotesQuery()
					.select(['note.id', 'note.tags'])
					.getQueryAndParameters();
				const tagRows = await this.notesRepository.query(`
					SELECT tag.name, COUNT(DISTINCT recap_note.note_id)::int AS count
					FROM (${tagSourceSql}) AS recap_note
					CROSS JOIN LATERAL unnest(recap_note.note_tags) AS tag(name)
					GROUP BY tag.name
					ORDER BY count DESC, tag.name ASC
					LIMIT 1
				`, tagSourceParams) as { name: string; count: number | string }[];
				const tag = tagRows[0] == null ? null : { name: tagRows[0].name, count: Number(tagRows[0].count) };

				const mostRenotedCandidate = await highlightNotesQuery()
					.andWhere('note.renoteCount > 0')
					.orderBy('note.renoteCount', 'DESC')
					.addOrderBy('note.id', 'DESC')
					.limit(1)
					.getOne();

				const mostRepliedCandidate = await highlightNotesQuery()
					.andWhere('note.repliesCount > 0')
					.orderBy('note.repliesCount', 'DESC')
					.addOrderBy('note.id', 'DESC')
					.limit(1)
					.getOne();

				const [reactionScoreSourceSql, reactionScoreSourceParams] = countableNotesQuery()
					.select('note.id', 'noteId')
					.addSelect('note.visibility', 'noteVisibility')
					.addSelect('note.localOnly', 'noteLocalOnly')
					.getQueryAndParameters();
				const receivedUserParamIndex = reactionScoreSourceParams.length + 1;
				const receivedReactionRows = await this.notesRepository.query(`
					SELECT recap_note."noteId" AS id,
						recap_note."noteVisibility" AS visibility,
						recap_note."noteLocalOnly" AS "localOnly",
						reaction.reaction AS name,
						COUNT(*)::int AS count,
						(COUNT(*) FILTER (WHERE reaction."userId" <> $${receivedUserParamIndex}))::int AS "receivedCount"
					FROM (${reactionScoreSourceSql}) AS recap_note
					INNER JOIN note_reaction reaction ON reaction."noteId" = recap_note."noteId"
					GROUP BY recap_note."noteId", recap_note."noteVisibility", recap_note."noteLocalOnly", reaction.reaction
				`, [...reactionScoreSourceParams, me.id]) as { id: string; visibility: string; localOnly: boolean; name: string; count: number | string; receivedCount: number | string }[];

				const reactionsByNote = new Map<string, { total: number; reactions: Record<string, number> }>();
				const receivedReactionTotals = new Map<string, number>();
				let totalReceivedReactions = 0;
				for (const row of receivedReactionRows) {
					const count = Number(row.count);
					const receivedCount = Number(row.receivedCount);
					const highlightCandidate = includeFollowers || (
						['public', 'public_non_ltl', 'home'].includes(row.visibility) &&
						!row.localOnly &&
						this.idService.parse(row.id).date.getTime() >= publicStart
					);
					if (highlightCandidate) {
						const noteEntry = reactionsByNote.get(row.id) ?? { total: 0, reactions: {} };
						noteEntry.total += count;
						noteEntry.reactions[row.name] = (noteEntry.reactions[row.name] ?? 0) + count;
						reactionsByNote.set(row.id, noteEntry);
					}
					if (receivedCount > 0) {
						receivedReactionTotals.set(row.name, (receivedReactionTotals.get(row.name) ?? 0) + receivedCount);
						totalReceivedReactions += receivedCount;
					}
				}

				let mostReactedSummary: { noteId: string; count: number; reactions: Record<string, number> } | null = null;
				for (const [noteId, summary] of reactionsByNote) {
					if (mostReactedSummary == null || summary.total > mostReactedSummary.count || (summary.total === mostReactedSummary.count && noteId > mostReactedSummary.noteId)) {
						mostReactedSummary = {
							noteId,
							count: summary.total,
							reactions: summary.reactions,
						};
					}
				}

				const reactionBaseQuery = () => {
					const query = shareableNotes()
						.innerJoin(MiNoteReaction, 'reaction', 'reaction.noteId = note.id')
						.leftJoin('note.reply', 'reply')
						.leftJoin('reply.user', 'replyUser')
						.leftJoin('note.renote', 'renote')
						.leftJoin('renote.user', 'renoteUser')
						.andWhere('reaction.userId = :reactionUserId', { reactionUserId: me.id })
						.andWhere(yearCondition('reaction'), yearParams)
						.andWhere("note.visibility IN ('public', 'public_non_ltl', 'home')")
						.andWhere('note.localOnly = FALSE');
					this.queryService.generateBlockedUserQueryForNotes(query, me);
					this.queryService.generateBlockedHostQueryForNote(query);
					this.queryService.generateSuspendedUserQueryForNote(query);
					return query;
				};

				const reactionPrivacyPairs = await reactionBaseQuery()
					.select('user.makeNotesHiddenBefore', 'hiddenBefore')
					.addSelect('user.makeNotesFollowersOnlyBefore', 'followersOnlyBefore')
					.groupBy('user.makeNotesHiddenBefore')
					.addGroupBy('user.makeNotesFollowersOnlyBefore')
					.getRawMany<{ hiddenBefore: number | null; followersOnlyBefore: number | null }>();

				const reactionVisibilityParams: Record<string, number | string> = {};
				const reactionVisibilityClauses = reactionPrivacyPairs.map((pair, index) => {
					const conditions: string[] = [];
					if (pair.hiddenBefore == null) {
						conditions.push('"user"."makeNotesHiddenBefore" IS NULL');
					} else {
						reactionVisibilityParams[`recapHiddenBefore${index}`] = pair.hiddenBefore;
						conditions.push(`"user"."makeNotesHiddenBefore" = :recapHiddenBefore${index}`);
					}
					if (pair.followersOnlyBefore == null) {
						conditions.push('"user"."makeNotesFollowersOnlyBefore" IS NULL');
					} else {
						reactionVisibilityParams[`recapFollowersOnlyBefore${index}`] = pair.followersOnlyBefore;
						conditions.push(`"user"."makeNotesFollowersOnlyBefore" = :recapFollowersOnlyBefore${index}`);
					}

					const visibleAfter = [
						minimumVisibleTime(pair.hiddenBefore),
						minimumVisibleTime(pair.followersOnlyBefore),
					].reduce<number | null>((latest, value) => value == null ? latest : Math.max(latest ?? 0, value), null);
					if (visibleAfter != null) {
						reactionVisibilityParams[`recapReactionVisibleLower${index}`] = this.idService.genMinimum(visibleAfter);
						conditions.push(`"note"."id" >= :recapReactionVisibleLower${index}`);
					}
					return `(${conditions.join(' AND ')})`;
				});

				const givenReactionRows = reactionVisibilityClauses.length === 0 ? [] : await reactionBaseQuery()
					.andWhere(`(${reactionVisibilityClauses.join(' OR ')})`, reactionVisibilityParams)
					.select('reaction.reaction', 'name')
					.addSelect('COUNT(reaction.id)', 'count')
					.groupBy('reaction.reaction')
					.orderBy('COUNT(reaction.id)', 'DESC')
					.addOrderBy('reaction.reaction', 'ASC')
					.limit(5)
					.getRawMany<{ name: string; count: number | string }>();
				const reactions = givenReactionRows.map(row => ({ name: row.name, count: Number(row.count) }));
				const receivedReactions = [...receivedReactionTotals.entries()]
					.map(([name, count]) => ({ name, count }))
					.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
					.slice(0, 5);

				const generatedAt = new Date();
				const payload: AnnualRecapPayload = {
					version: 4,
					notesCount,
					activeDays,
					longestStreak,
					months,
					minutesOfYear,
					tag,
					reactions,
					receivedReactions,
					totalReceivedReactions,
					busiestDay,
					mostRenoted: mostRenotedCandidate == null ? null : {
						noteId: mostRenotedCandidate.id,
						count: mostRenotedCandidate.renoteCount,
					},
					mostReacted: mostReactedSummary,
					mostReplied: mostRepliedCandidate == null ? null : {
						noteId: mostRepliedCandidate.id,
						count: mostRepliedCandidate.repliesCount,
					},
				};

				if (await this.redisClient.get(lockKey) !== lockToken) {
					throw new ApiError(meta.errors.generationInProgress);
				}
				const recapId = lockedCached?.id ?? this.idService.gen(generatedAt.getTime());
				await this.annualRecapsRepository.save({
					id: recapId,
					userId: me.id,
					year,
					includeFollowers,
					generatedAt,
					payload,
				});
				const savedRecap = await this.annualRecapsRepository.findOneByOrFail({ id: recapId });

				// finallyで統計ロックを解放してから画像生成へ進むよう、Promiseをawaitしない。
				// その間に失敗してもunhandled rejectionにならないよう、返すPromiseへ事前にrejection handlerを付ける。
				return trackReturnedRejection(createResponse(savedRecap, payload));
			} finally {
				clearInterval(lockRenewal);
				await this.redisClient.eval(
					'if redis.call(\'get\', KEYS[1]) == ARGV[1] then return redis.call(\'del\', KEYS[1]) end return 0',
					1, lockKey, lockToken,
				).catch(() => undefined);
			}
		});
	}
}
