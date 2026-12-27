/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { In } from 'typeorm';
import { FanoutTimelineService } from '@/core/FanoutTimelineService.js';
import type { GlobalEvents } from '@/core/GlobalEventService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { bindThis } from '@/decorators.js';
import { DI } from '@/di-symbols.js';
import * as Acct from '@/misc/acct.js';
import type { AntennaMatchInfo } from '@/misc/antenna-match.js';
import { findAntennaRegexMatches, REGEX_GROUP_LIMIT, REGEX_KEYWORDS_PER_GROUP_LIMIT, REGEX_PATTERN_MAX_LENGTH, testAntennaRegex, type AntennaKeywordMode } from '@/misc/antenna-regex.js';
import type { Packed } from '@/misc/json-schema.js';
import type { AntennasRepository, UserListMembershipsRepository } from '@/models/_.js';
import { ANTENNA_USERS_MAX } from '@/models/Antenna.js';
import type { MiAntenna } from '@/models/Antenna.js';
import type { MiNote } from '@/models/Note.js';
import type { MiUser } from '@/models/User.js';
import { LoggerService } from '@/core/LoggerService.js';
import type Logger from '@/logger.js';
import { CacheService } from './CacheService.js';
import type { OnApplicationShutdown } from '@nestjs/common';

export interface Match {
	keyword: string;
	start: number;
	end: number;
	groupIndex?: number;
	type?: 'include' | 'exclude';
}

type NoteUser = Pick<MiUser, 'id' | 'username' | 'host' | 'isBot'>;

type NoteMatchCache = {
	rawText?: string;
	lowerText?: string;
	userAcct?: string;
};

type NormalizedKeywordGroups = {
	/** 評価に使う正規化済みキーワード (literal は切り詰め・小文字化済み、regex は原文のまま) */
	match: string[][];
	/** マッチ理由として返す元のキーワード (評価対象と同じ件数・順序) */
	display: string[][];
};

type AntennaKeywordCacheEntry = {
	keywordMode: AntennaKeywordMode;
	keywords: NormalizedKeywordGroups;
	excludeKeywords: NormalizedKeywordGroups;
	mustExcludeKeywords: NormalizedKeywordGroups;
};

/**
 * 文字列を先頭から maxLength 文字 (コードポイント単位、API の maxLength と同じ数え方) までに切り詰める。
 * サロゲートペアの途中で切らないよう、コードユニット単位の slice は使わない
 */
function truncateByCodePoints(str: string, maxLength: number): string {
	// コードポイント数はコードユニット数以下なので、それで収まるなら切り詰める必要はない
	if (str.length <= maxLength) return str;

	let index = 0;
	for (let count = 0; count < maxLength && index < str.length; count++) {
		index += str.codePointAt(index)! > 0xffff ? 2 : 1;
	}
	return str.slice(0, index);
}

@Injectable()
export class AntennaService implements OnApplicationShutdown {
	private logger: Logger;
	private antennasFetched: boolean;
	private antennas: MiAntenna[];
	// ノートごとに users をパースし直さないよう、アンテナ (のオブジェクト) ごとに正規化済みの acct を保持する
	// アンテナが更新されるとオブジェクトごと差し替えられるので、WeakMap で古いものは自然に破棄される
	private antennaUserAcctsCache = new WeakMap<MiAntenna, Set<string>>();
	// 同様に、ノートごとにキーワードを正規化し直さないよう、アンテナごとに正規化済みのキーワードを保持する
	private antennaKeywordsCache = new WeakMap<MiAntenna, AntennaKeywordCacheEntry>();

	private getCombinedNoteText(note: MiNote | Packed<'Note'>): string {
		return [note.text, note.cw]
			.filter((t): t is string => t != null && t !== '')
			.join('\n');
	}

	private escapeRegExp(s: string): string {
		return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	}

	// ノートごと・アンテナごとに同じキーワードの正規表現を作り直さないよう使い回す。
	// matchAll は内部で正規表現を複製するので、g フラグ付きでも共有して問題ない
	private keywordRegExpCache = new Map<string, RegExp>();
	private static readonly KEYWORD_REGEXP_CACHE_MAX = 10000;

	private getKeywordRegExp(keyword: string, caseSensitive: boolean): RegExp {
		const flags = caseSensitive ? 'gu' : 'gui';
		const cacheKey = `${flags}:${keyword}`;
		let regex = this.keywordRegExpCache.get(cacheKey);
		if (regex != null) {
			// Map は挿入順を保つので、使ったものを末尾に移して LRU にする
			this.keywordRegExpCache.delete(cacheKey);
		} else {
			regex = new RegExp(`(?=(${this.escapeRegExp(keyword)}))`, flags);
			if (this.keywordRegExpCache.size >= AntennaService.KEYWORD_REGEXP_CACHE_MAX) {
				// いちばん長く使われていないものを捨てる
				const oldest = this.keywordRegExpCache.keys().next().value;
				if (oldest != null) this.keywordRegExpCache.delete(oldest);
			}
		}
		this.keywordRegExpCache.set(cacheKey, regex);
		return regex;
	}

	@bindThis
	public findAllMatches(text: string, keywords: string[], caseSensitive: boolean, keywordMode: AntennaKeywordMode = 'literal', firstMatchOnly = false): Match[] {
		// literalでは空テキストに非空キーワードはマッチし得ないので早期リターンできるが、
		// regexでは '^$' や 'a*' のように空文字列にマッチする式があるため除外しない
		if (!text && keywordMode !== 'regex') return [];
		const matches: Match[] = [];

		for (const keyword of keywords) {
			if (!keyword) continue;
			if (keywordMode === 'regex') {
				// regexモードでは1項目全体を1つの式として評価する (空白などでは分割しない)
				// SCOREのグループ判定では有無だけ分かればよいので firstMatchOnly で全件収集を避ける
				matches.push(...findAntennaRegexMatches(keyword, text, caseSensitive, firstMatchOnly ? 1 : undefined));
				continue;
			}
			const regex = this.getKeywordRegExp(keyword, caseSensitive);

			for (const match of text.matchAll(regex)) {
				matches.push({
					keyword: keyword,
					start: match.index!,
					end: match.index! + match[1].length,
				});
			}
		}
		return matches;
	}

	@bindThis
	public deduplicateOverlappingMatches(matches: Match[]): Match[] {
		if (matches.length === 0) return [];

		// キーワードごとにグループ化して重複排除
		const byKeyword = new Map<string, Match[]>();
		for (const m of matches) {
			if (!byKeyword.has(m.keyword)) {
				byKeyword.set(m.keyword, []);
			}
			byKeyword.get(m.keyword)!.push(m);
		}

		const result: Match[] = [];
		for (const [, keywordMatches] of byKeyword) {
			// 同一キーワード内でのみ重複排除
			const sorted = [...keywordMatches].sort((a, b) => a.start - b.start);
			let lastEnd = -1;
			for (const match of sorted) {
				if (match.start >= lastEnd) {
					result.push(match);
					lastEnd = match.end;
				}
			}
		}
		return result;
	}

	constructor(
		@Inject(DI.redisForTimelines)
		private redisForTimelines: Redis.Redis,

		@Inject(DI.redisForSub)
		private redisForSub: Redis.Redis,

		@Inject(DI.antennasRepository)
		private antennasRepository: AntennasRepository,

		@Inject(DI.userListMembershipsRepository)
		private userListMembershipsRepository: UserListMembershipsRepository,

		private loggerService: LoggerService,
		private cacheService: CacheService,
		private utilityService: UtilityService,
		private globalEventService: GlobalEventService,
		private fanoutTimelineService: FanoutTimelineService,
	) {
		this.logger = this.loggerService.getLogger('antenna');
		this.antennasFetched = false;
		this.antennas = [];

		this.redisForSub.on('message', this.onRedisMessage);
	}

	@bindThis
	private async onRedisMessage(_: string, data: string): Promise<void> {
		const obj = JSON.parse(data);

		if (obj.channel === 'internal') {
			const { type, body } = obj.message as GlobalEvents['internal']['payload'];
			switch (type) {
				case 'antennaCreated':
					this.antennas.push({ // TODO: このあたりのデシリアライズ処理は各modelファイル内に関数としてexportしたい
						...body,
						lastUsedAt: new Date(body.lastUsedAt),
						user: null, // joinなカラムは通常取ってこないので
						userList: null, // joinなカラムは通常取ってこないので
					});
					break;
				case 'antennaUpdated': {
					const idx = this.antennas.findIndex(a => a.id === body.id);
					if (idx >= 0) {
						// 無効化されたアンテナはキャッシュから外す。
						// 放っておくと isActive=false になったアンテナの配信が続き、再起動で突然止まる
						if (body.isActive === false) {
							this.antennas.splice(idx, 1);
						} else {
							this.antennas[idx] = { // TODO: このあたりのデシリアライズ処理は各modelファイル内に関数としてexportしたい
								...body,
								lastUsedAt: new Date(body.lastUsedAt),
								user: null, // joinなカラムは通常取ってこないので
								userList: null, // joinなカラムは通常取ってこないので
							};
						}
					} else if (body.isActive !== false) {
						// サーバ起動時にactiveじゃなかった場合、リストに持っていないので追加する必要あり
						this.antennas.push({ // TODO: このあたりのデシリアライズ処理は各modelファイル内に関数としてexportしたい
							...body,
							lastUsedAt: new Date(body.lastUsedAt),
							user: null, // joinなカラムは通常取ってこないので
							userList: null, // joinなカラムは通常取ってこないので
						});
					}
				}
					break;
				case 'antennaDeleted':
					this.antennas = this.antennas.filter(a => a.id !== body.id);
					break;
				default:
					break;
			}
		}
	}

	@bindThis
	public async addNoteToAntennas(note: MiNote, noteUser: NoteUser): Promise<{ antenna: MiAntenna; match: AntennaMatchInfo }[]> {
		const antennas = await this.getAntennas();
		// 本文と投稿者の acct は必要になった時点で正規化し、このノートの判定中だけ共有する
		const noteCache: NoteMatchCache = {};
		const results = await Promise.all(antennas.map(async (antenna) => {
			try {
				const hit = await this.checkHitAntenna(antenna, note, noteUser, noteCache);
				if (!hit) return null;
				return { antenna, match: this.getAntennaMatchInfo(antenna, note, noteCache) };
			} catch (err) {
				// 判定に失敗したアンテナは不一致扱い(除外側)にして、他のアンテナへの配信とノート作成全体を止めない
				this.logger.warn(`Failed to check antenna hit (antenna: ${antenna.id}, note: ${note.id})`, { err });
				return null;
			}
		}));
		const matchedAntennas = results.filter((x): x is NonNullable<typeof x> => x != null);

		const redisPipeline = this.redisForTimelines.pipeline();

		for (const { antenna } of matchedAntennas) {
			this.fanoutTimelineService.push(`antennaTimeline:${antenna.id}`, note.id, 200, redisPipeline);
		}

		redisPipeline.exec();

		return matchedAntennas;
	}

	// NOTE: フォローしているユーザーのノート、リストのユーザーのノート、グループのユーザーのノート指定はパフォーマンス上の理由で無効になっている

	@bindThis
	public async checkHitAntenna(antenna: MiAntenna, note: MiNote | Packed<'Note'>, noteUser: NoteUser, noteCache: NoteMatchCache = {}): Promise<boolean> {
		if (antenna.excludeNotesInSensitiveChannel && note.channel?.isSensitive) return false;

		if (antenna.excludeBots && noteUser.isBot) return false;

		if (antenna.localOnly && noteUser.host != null) return false;

		if (!antenna.withReplies && note.replyId != null) return false;

		if (note.visibility === 'specified') {
			if (note.userId !== antenna.userId) {
				if (note.visibleUserIds == null) return false;
				if (!note.visibleUserIds.includes(antenna.userId)) return false;
			}
		}

		if (note.visibility === 'followers') {
			const isFollowing = Object.hasOwn(await this.cacheService.userFollowingsCache.fetch(antenna.userId), note.userId);
			if (!isFollowing && antenna.userId !== note.userId) return false;
		}

		if (antenna.onlyFollowers) {
			// Don't filter notes from the antenna owner
			if (antenna.userId !== note.userId) {
				// Check if the note author is a follower of the antenna owner.
				// This is equivalent to checking if the antenna owner is being followed by the note author.
				const isFollower = Object.hasOwn(await this.cacheService.userFollowingsCache.fetch(note.userId), antenna.userId);
				if (!isFollower) return false;
			}
		}

		if (antenna.src === 'home') {
			// TODO
		} else if (antenna.src === 'list') {
			if (antenna.userListId == null) return false;
			const exists = await this.userListMembershipsRepository.exists({
				where: {
					userListId: antenna.userListId,
					userId: note.userId,
				},
			});
			if (!exists) return false;
		} else if (antenna.src === 'users' || antenna.src === 'users_blacklist') {
			noteCache.userAcct ??= this.utilityService.getFullApAccount(noteUser.username, noteUser.host).toLowerCase();
			const isListed = this.getAntennaUserAccts(antenna).has(noteCache.userAcct);
			if (antenna.src === 'users' ? !isListed : isListed) return false;
		}

		const keywordResult = this.evaluateKeywordMatch(antenna, note, noteCache);
		if (!keywordResult.hit) return false;

		// 表示側(取得API・ストリーム)と同じく、ミュートしているユーザーと自分をブロックしているユーザーが関わるノートを受信時にも除外する
		const relatedUserIds = this.getNoteRelatedUserIds(note).filter(id => id !== antenna.userId);
		if (relatedUserIds.length > 0) {
			const [mutingUserIds, blockingUserIds] = await Promise.all([
				this.cacheService.userMutingsCache.fetch(antenna.userId),
				this.cacheService.userBlockedCache.fetch(antenna.userId),
			]);
			if (relatedUserIds.some(id => mutingUserIds.has(id) || blockingUserIds.has(id))) return false;
		}

		if (antenna.withFile) {
			if (note.fileIds && note.fileIds.length === 0) return false;
		}

		// TODO: eval expression

		return true;
	}

	/**
	 * キーワード条件の評価。ヒットするかどうかに加えて、マッチしたグループ(マッチ理由)を返す。
	 * mustExcludeKeywords・SCOREモード・通常モードの意味は従来どおり。
	 */
	@bindThis
	public evaluateKeywordMatch(antenna: MiAntenna, note: (MiNote | Packed<'Note'>), noteCache: NoteMatchCache = {}): { hit: boolean } & AntennaMatchInfo {
		const noMatch: { hit: boolean } & AntennaMatchInfo = { hit: false, matchedKeywords: [], matchedExcludeKeywords: [] };
		const normalized = this.getAntennaKeywords(antenna);
		const keywordMode = normalized.keywordMode;
		const keywords = normalized.keywords.match;
		const displayKeywords = normalized.keywords.display;
		const excludeKeywords = normalized.excludeKeywords.match;
		const displayExcludeKeywords = normalized.excludeKeywords.display;
		const mustExcludeKeywords = normalized.mustExcludeKeywords.match;

		// 本文は必要になった時点で正規化し、このノートの判定中だけ共有する
		const getRawText = (): string => (noteCache.rawText ??= this.getCombinedNoteText(note));
		const getMatchText = (): string => (keywordMode === 'literal' && !antenna.caseSensitive)
			? (noteCache.lowerText ??= getRawText().toLowerCase())
			: getRawText();

		// 強制除外ワードは、スコアリングモード利用時のみ有効とする
		if (antenna.expression === 'SCORE') {
			if (mustExcludeKeywords.length > 0) {
				if (note.text != null || note.cw != null) {
					const _text = getMatchText();

					const matched = mustExcludeKeywords.some(and =>
						and.every(keyword => this.includesKeyword(_text, keyword, antenna.caseSensitive, keywordMode)));

					if (matched) return noMatch;
				}
			}
		}

		if (antenna.expression === 'SCORE') {
			let score = 0;
			const metIncludeIndices: number[] = [];
			const metExcludeIndices: number[] = [];

			if (keywords.length > 0 || excludeKeywords.length > 0) {
				if (note.text != null || note.cw != null) {
					const _text = getRawText();
					// SCORE は大文字小文字を区別しない場合も元の表記で照合する
					// (トルコ語の İ など、小文字化すると元の文字と一致しなくなるケースがあるため)。
					// 長さ上限は通常モードと同じく切り詰め後の値で維持する
					const scoreKeywords = keywordMode === 'regex'
						? keywords
						: displayKeywords.map(group => group.map(keyword => truncateByCodePoints(keyword, REGEX_PATTERN_MAX_LENGTH)));
					const scoreExcludeKeywords = keywordMode === 'regex'
						? excludeKeywords
						: displayExcludeKeywords.map(group => group.map(keyword => truncateByCodePoints(keyword, REGEX_PATTERN_MAX_LENGTH)));
					const collectMatches = (keywordGroups: string[][], type: 'include' | 'exclude'): Match[] => {
						return keywordGroups.flatMap((and, groupIdx) =>
							this.findAllMatches(_text, and, antenna.caseSensitive, keywordMode, keywordMode === 'regex').map(match => ({
								...match,
								groupIndex: groupIdx,
								type: type,
							})),
						);
					};

					const allMatches: Match[] = [
						...collectMatches(scoreKeywords, 'include'),
						...collectMatches(scoreExcludeKeywords, 'exclude'),
					];

					// グループごと（type, groupIndex）に重複排除を行い、独立評価
					const validMatchesMap = new Map<string, Match[]>();
					const groupBy = (m: Match) => `${m.type}:${m.groupIndex}`;

					const groupedMatches = new Map<string, Match[]>();
					for (const match of allMatches) {
						const key = groupBy(match);
						if (!groupedMatches.has(key)) {
							groupedMatches.set(key, []);
						}
						groupedMatches.get(key)!.push(match);
					}

					// 各グループ内で重複排除
					for (const [key, matches] of groupedMatches) {
						validMatchesMap.set(key, this.deduplicateOverlappingMatches(matches));
					}

					// スコア計算とマッチしたグループの収集
					const collectMetGroups = (keywordGroups: string[][], type: 'include' | 'exclude'): number[] => {
						return keywordGroups.flatMap((and, i) => {
							const groupMatches = validMatchesMap.get(`${type}:${i}`) || [];
							// このグループ内のすべてのキーワードについて、少なくとも1つの有効なものが存在するか確認
							return and.every(kw => groupMatches.some(m => m.keyword === kw)) ? [i] : [];
						});
					};

					metIncludeIndices.push(...collectMetGroups(scoreKeywords, 'include'));
					metExcludeIndices.push(...collectMetGroups(scoreExcludeKeywords, 'exclude'));
					score = metIncludeIndices.length - metExcludeIndices.length;
				}
			}

			if (keywords.length > 0 && score <= 0) return noMatch;
			if (keywords.length === 0 && excludeKeywords.length > 0 && score < 0) return noMatch;

			return {
				hit: true,
				matchedKeywords: metIncludeIndices.map(i => displayKeywords[i]),
				matchedExcludeKeywords: metExcludeIndices.map(i => displayExcludeKeywords[i]),
			};
		} else {
			const matchedKeywordIndices: number[] = [];

			if (keywords.length > 0) {
				if (note.text == null && note.cw == null) return noMatch;

				const _text = getMatchText();

				for (let i = 0; i < keywords.length; i++) {
					const and = keywords[i];
					if (and.every(keyword => this.includesKeyword(_text, keyword, antenna.caseSensitive, keywordMode))) {
						matchedKeywordIndices.push(i);
					}
				}

				if (matchedKeywordIndices.length === 0) return noMatch;
			}

			if (excludeKeywords.length > 0) {
				if (note.text != null || note.cw != null) {
					const _text = getMatchText();

					const matched = excludeKeywords.some(and =>
						and.every(keyword => this.includesKeyword(_text, keyword, antenna.caseSensitive, keywordMode)));

					if (matched) return noMatch;
				}
			}

			return {
				hit: true,
				matchedKeywords: matchedKeywordIndices.map(i => displayKeywords[i]),
				matchedExcludeKeywords: [],
			};
		}
	}

	// 表示用: 現在の条件でどのキーワードグループにマッチするかを再計算する(受信当時の理由の復元ではない)
	@bindThis
	public getAntennaMatchInfo(antenna: MiAntenna, note: (MiNote | Packed<'Note'>), noteCache: NoteMatchCache = {}): AntennaMatchInfo {
		const result = this.evaluateKeywordMatch(antenna, note, noteCache);
		return {
			matchedKeywords: result.matchedKeywords,
			matchedExcludeKeywords: result.matchedExcludeKeywords,
		};
	}

	// ノートの作者・返信先の作者・リノート元の作者のIDを集める(MiNoteとPacked<'Note'>の両方に対応)
	private getNoteRelatedUserIds(note: MiNote | Packed<'Note'>): MiUser['id'][] {
		const ids = new Set<MiUser['id']>([note.userId]);
		const replyUserId = 'replyUserId' in note ? note.replyUserId : note.reply?.userId ?? null;
		const renoteUserId = 'renoteUserId' in note ? note.renoteUserId : note.renote?.userId ?? null;
		if (replyUserId != null) ids.add(replyUserId);
		if (renoteUserId != null) ids.add(renoteUserId);
		return [...ids];
	}

	private includesKeyword(text: string, keyword: string, caseSensitive: boolean, keywordMode: AntennaKeywordMode = 'literal'): boolean {
		if (keywordMode === 'regex') {
			return testAntennaRegex(keyword, text, caseSensitive);
		}
		// text と keyword は呼び出し側で同じ形式 (大文字小文字を区別しない場合は小文字化済み) に正規化して渡す
		return text.includes(keyword);
	}

	@bindThis
	private getAntennaKeywords(antenna: MiAntenna): AntennaKeywordCacheEntry {
		let cached = this.antennaKeywordsCache.get(antenna);
		if (cached == null) {
			const keywordMode: AntennaKeywordMode = antenna.keywordMode ?? 'literal';
			cached = {
				keywordMode,
				keywords: this.normalizeKeywords(antenna.keywords, antenna.caseSensitive, keywordMode),
				excludeKeywords: this.normalizeKeywords(antenna.excludeKeywords, antenna.caseSensitive, keywordMode),
				mustExcludeKeywords: this.normalizeKeywords(antenna.mustExcludeKeywords ?? [], antenna.caseSensitive, keywordMode),
			};
			this.antennaKeywordsCache.set(antenna, cached);
		}
		return cached;
	}

	// 上限の導入前に保存されたものなど、上限を超える指定があっても評価する数・長さは上限までに抑える
	@bindThis
	private normalizeKeywords(keywords: string[][], caseSensitive: boolean, keywordMode: AntennaKeywordMode): NormalizedKeywordGroups {
		// API の検証 (keywordMode に関わらず findAntennaKeywordLimitViolation を使う) と同じ上限を評価側でも適用する。
		// literal は切り詰め・小文字化して比較するが、regex は1項目全体を1つの式として扱うため原文のまま評価する
		const groupsMax = REGEX_GROUP_LIMIT;
		const perGroupMax = REGEX_KEYWORDS_PER_GROUP_LIMIT;
		const match: string[][] = [];
		const display: string[][] = [];

		for (const group of keywords) {
			const normalized: string[] = [];
			const original: string[] = [];

			for (const keyword of group) {
				// Clean up
				if (keyword === '') continue;

				if (keywordMode === 'regex') {
					normalized.push(keyword);
				} else {
					const word = truncateByCodePoints(keyword, REGEX_PATTERN_MAX_LENGTH);
					normalized.push(caseSensitive ? word : word.toLowerCase());
				}
				original.push(keyword);

				if (normalized.length >= perGroupMax) break;
			}

			if (normalized.length > 0) {
				match.push(normalized);
				display.push(original);
			}

			if (match.length >= groupsMax) break;
		}

		return { match, display };
	}

	@bindThis
	private getAntennaUserAccts(antenna: MiAntenna): Set<string> {
		let accts = this.antennaUserAcctsCache.get(antenna);
		if (accts == null) {
			accts = new Set(antenna.users.slice(0, ANTENNA_USERS_MAX).map(x => {
				const { username, host } = Acct.parse(x);
				return this.utilityService.getFullApAccount(username, host).toLowerCase();
			}));
			this.antennaUserAcctsCache.set(antenna, accts);
		}
		return accts;
	}

	@bindThis
	public async getAntennas() {
		if (!this.antennasFetched) {
			this.antennas = await this.antennasRepository.findBy({
				isActive: true,
			});
			this.antennasFetched = true;
		}

		return this.antennas;
	}

	@bindThis
	public async onMoveAccount(src: MiUser, dst: MiUser): Promise<void> {
		// There is a possibility for users to add the srcUser to their antennas, but it's low, so we don't check it.

		// Get MiAntenna[] from cache and filter to select antennas with the src user is in the users list
		const srcUserAcct = this.utilityService.getFullApAccount(src.username, src.host).toLowerCase();
		const antennasToMigrate: { id: MiAntenna['id']; srcEntry: string }[] = [];
		for (const antenna of await this.getAntennas()) {
			const srcEntry = antenna.users.find(user => {
				const { username, host } = Acct.parse(user);
				return this.utilityService.getFullApAccount(username, host).toLowerCase() === srcUserAcct;
			});
			if (srcEntry != null) antennasToMigrate.push({ id: antenna.id, srcEntry });
		}

		if (antennasToMigrate.length === 0) return;

		const antennaIds = antennasToMigrate.map(x => x.id);

		const dstUserAcct = '@' + Acct.toString({ username: dst.username, host: dst.host });

		for (const { id, srcEntry } of antennasToMigrate) {
			// 移行先を users の末尾に追加する。
			// ただし既に上限に達している場合は、追加しても評価の対象外になる (編集時も上限超過で保存できなくなる) ため、
			// 移行元のエントリを移行先で置き換える
			await this.antennasRepository.createQueryBuilder('antenna')
				.update()
				.set({
					users: () => `CASE
						WHEN :dstUserAcct = ANY(antenna.users) THEN antenna.users
						WHEN cardinality(antenna.users) < :usersMax THEN array_append(antenna.users, :dstUserAcct)
						ELSE array_replace(antenna.users, :srcEntry, :dstUserAcct)
					END`,
				})
				.where('antenna.id = :id', { id })
				.setParameters({ dstUserAcct, srcEntry, usersMax: ANTENNA_USERS_MAX })
				.execute();
		}

		// announce update to event
		for (const newAntenna of await this.antennasRepository.findBy({ id: In(antennaIds) })) {
			this.globalEventService.publishInternalEvent('antennaUpdated', newAntenna);
		}
	}

	@bindThis
	public dispose(): void {
		this.redisForSub.off('message', this.onRedisMessage);
	}

	@bindThis
	public onApplicationShutdown(signal?: string | undefined): void {
		this.dispose();
	}
}
