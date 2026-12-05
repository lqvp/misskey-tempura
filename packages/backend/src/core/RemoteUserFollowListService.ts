/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import promiseLimit from 'promise-limit';
import { Inject, Injectable } from '@nestjs/common';
import { IsNull } from 'typeorm';
import type { MiRemoteUser, MiUser } from '@/models/User.js';
import type { UsersRepository } from '@/models/_.js';
import { DI } from '@/di-symbols.js';
import type { Packed } from '@/misc/json-schema.js';
import { bindThis } from '@/decorators.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { RemoteUserResolveService } from '@/core/RemoteUserResolveService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { ApResolverService, type Resolver } from '@/core/activitypub/ApResolverService.js';
import type { IObject } from '@/core/activitypub/type.js';
import { ApPersonService } from '@/core/activitypub/models/ApPersonService.js';
import type Logger from '@/logger.js';

type RemoteFollowListKind = 'following' | 'followers';

type PaginationParams = {
	sinceId?: string;
	untilId?: string;
	sinceDate?: number;
	untilDate?: number;
	limit: number;
};

type RemoteUserReference = {
	username: string;
	host: string;
};

type RemoteFollowListEntry = {
	id: string;
	createdAt: string;
	user: unknown;
};

type ResolvedFollowListEntry = {
	id: string;
	createdAt: string;
	user: MiUser;
};

type ApCursor = {
	collectionUrl: string;
	pageUrl: string;
	offset: number;
	index: number;
};

type ApFollowListEntry = {
	id: string;
	index: number;
	actorUri: string;
};

function isObjectRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

@Injectable()
export class RemoteUserFollowListService {
	private logger: Logger;
	private resolutionFailures = new Map<string, number>();

	constructor(
		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		private httpRequestService: HttpRequestService,
		private loggerService: LoggerService,
		private remoteUserResolveService: RemoteUserResolveService,
		private userEntityService: UserEntityService,
		private utilityService: UtilityService,
		private apResolverService: ApResolverService,
		private apPersonService: ApPersonService,
	) {
		this.logger = this.loggerService.getLogger('remote-follow-list');
	}

	/**
	 * リモートサーバーから following/followers を取得し、
	 * 一覧に含まれるユーザーをこのサーバー側のユーザーとして解決して返す。
	 * 取得できない場合は null を返し、呼び出し側が従来どおりローカルに
	 * federation 済みの部分集合へフォールバックする。
	 */
	@bindThis
	public async fetch(
		user: MiRemoteUser,
		kind: RemoteFollowListKind,
		pagination: PaginationParams,
		me?: { id: MiUser['id'] } | null,
	): Promise<Packed<'Following'>[] | null> {
		if (!this.utilityService.isFederationAllowedHost(user.host)) return null;

		const sinceApiRowId = pagination.sinceId != null ? this.decodeApiCursor(pagination.sinceId) : null;
		const untilApiRowId = pagination.untilId != null ? this.decodeApiCursor(pagination.untilId) : null;
		const isApCursor = pagination.untilId != null && this.decodeApCursor(pagination.untilId) != null;
		const isApSinceCursor = pagination.sinceId != null && this.decodeApCursor(pagination.sinceId) != null;
		if (isApSinceCursor) return [];

		// ローカルfallbackのIDはremote cursorと区別できないため、remote側へ送らずローカル検索へ戻す。
		// ただし '0' は古い順の初回取得を表す番兵で、まだ取得元が決まっていない。
		if ((pagination.sinceId != null && pagination.sinceId !== '0' && sinceApiRowId == null) || (pagination.untilId != null && untilApiRowId == null && !isApCursor)) return null;

		if (sinceApiRowId != null || untilApiRowId != null) {
			const apiResult = await this.fetchViaMisskeyApi(user, kind, {
				...pagination,
				sinceId: sinceApiRowId ?? pagination.sinceId,
				untilId: untilApiRowId ?? pagination.untilId,
			}, me);
			// 取得元が分かっているcursorをローカルIDとして解釈すると重複や逆流が起きるため、混ぜずに打ち切る。
			return apiResult ?? [];
		}

		if (!isApCursor) {
			const apiResult = await this.fetchViaMisskeyApi(user, kind, pagination, me);
			if (apiResult != null) return apiResult;
		}

		const apResult = await this.fetchViaActivityPub(user, kind, pagination, me);
		return isApCursor ? apResult ?? [] : apResult;
	}

	/**
	 * 本家 Misskey や互換サーバーが公開している users/following, users/followers API から取得する。
	 * API が認証必須・未実装・失敗の場合は null を返し、ActivityPub collection による取得へ進む。
	 */
	private async fetchViaMisskeyApi(
		user: MiRemoteUser,
		kind: RemoteFollowListKind,
		pagination: PaginationParams,
		me?: { id: MiUser['id'] } | null,
	): Promise<Packed<'Following'>[] | null> {
		try {
			const origin = this.getOrigin(user);
			if (origin == null) return null;

			const remoteUserId = await this.fetchRemoteUserId(user, origin);
			if (remoteUserId == null) return null;

			const body: Record<string, unknown> = {
				userId: remoteUserId,
				limit: pagination.limit,
			};
			if (pagination.sinceId != null) body.sinceId = pagination.sinceId;
			if (pagination.untilId != null) body.untilId = pagination.untilId;
			if (pagination.sinceDate != null) body.sinceDate = pagination.sinceDate;
			if (pagination.untilDate != null) body.untilDate = pagination.untilDate;

			const response = await this.postApi(origin, `/api/users/${kind}`, body);
			if (!Array.isArray(response)) return null;

			const entries = response.map(item => this.normalizeEntry(item, kind)).filter((entry): entry is RemoteFollowListEntry => entry != null);
			const candidates = entries.map(entry => ({
				entry,
				reference: this.normalizeUserReference(entry.user, user.host),
			})).filter((candidate): candidate is { entry: RemoteFollowListEntry; reference: RemoteUserReference } => candidate.reference != null).slice(0, pagination.limit);
			if (entries.length === 0) return [];
			if (candidates.length === 0) return null;

			const limitResolve = promiseLimit<{ entry: RemoteFollowListEntry; user: MiUser } | null>(4);
			const resolvedEntries = (await Promise.all(candidates.map(({ entry, reference }) => limitResolve(async () => {
				const resolvedUser = await this.resolveUserReference(reference);
				return resolvedUser == null ? null : { entry, user: resolvedUser };
			})))).filter((entry): entry is { entry: RemoteFollowListEntry; user: MiUser } => entry != null);

			if (resolvedEntries.length === 0) return null;

			return await this.packResolvedEntries(user, kind, resolvedEntries.map(({ entry, user: resolvedUser }) => ({
				id: this.encodeApiCursor(entry.id),
				createdAt: entry.createdAt,
				user: resolvedUser,
			})), me);
		} catch (err) {
			this.logger.warn(`Failed to fetch remote ${kind} through Misskey API for ${user.username}@${user.host}`, {
				e: err,
			});
			return null;
		}
	}

	/**
	 * ActivityPub の following/followers collection をページングしながら取得する。
	 * collection には各行の cursor が含まれないため、取得位置を符号化した疑似 ID を返し、
	 * 次回の untilId から同じ位置の直後を再構成する。
	 */
	private async fetchViaActivityPub(
		user: MiRemoteUser,
		kind: RemoteFollowListKind,
		pagination: PaginationParams,
		me?: { id: MiUser['id'] } | null,
	): Promise<Packed<'Following'>[] | null> {
		try {
			// ActivityPub collection には行ごとの作成日時や cursor がなく、新規方向や日付条件を正しく適用できない。
			// 誤った一覧を返すより、ローカルに federation 済みの部分集合へフォールバックする。
			if (pagination.sinceId != null || pagination.sinceDate != null || pagination.untilDate != null) return null;

			const cursor = pagination.untilId != null ? this.decodeApCursor(pagination.untilId) : null;
			if (pagination.untilId != null && cursor == null) return null;

			const resolver = await this.apResolverService.createResolver();
			const actor = await resolver.resolve(user.uri);
			const collectionRef = (actor as unknown as Record<string, unknown>)[kind] as string | IObject | undefined;
			if (collectionRef == null) return null;

			const collection = await resolver.resolveCollection(collectionRef);
			const collectionUrl = this.extractApUrl(collectionRef);
			const collectionRecord = collection as unknown as Record<string, unknown>;
			const inlineItems = collectionRecord.orderedItems ?? collectionRecord.items;
			const embeddedFirstPage = isObjectRecord(collection.first) && this.extractApUrl(collection.first) == null && (collection.first.orderedItems != null || collection.first.items != null)
				? collection.first
				: null;
			const inlineFirstPage = (embeddedFirstPage ?? (embeddedFirstPage == null && inlineItems != null ? collection : null)) as IObject | null;
			const firstPageUrl = this.extractApUrl(collection.first) ?? (inlineFirstPage != null ? collectionUrl : null);
			if (firstPageUrl == null || collectionUrl == null || !this.isSameOrigin(firstPageUrl, collectionUrl)) return null;
			if (cursor != null && (cursor.collectionUrl !== collectionUrl || !this.isSameOrigin(cursor.pageUrl, collectionUrl))) return null;

			const entries = await this.collectApEntries(resolver, firstPageUrl, collectionUrl, pagination.limit, cursor, inlineFirstPage ?? undefined);
			if (entries == null) return null;
			if (entries.length === 0) return [];

			const limitResolve = promiseLimit<{ entry: ApFollowListEntry; user: MiUser } | null>(4);
			const resolvedEntries = (await Promise.all(entries.map(entry => limitResolve(async () => {
				const resolvedUser = await this.resolveApActor(entry.actorUri);
				return resolvedUser == null ? null : { entry, user: resolvedUser };
			})))).filter((entry): entry is { entry: ApFollowListEntry; user: MiUser } => entry != null);

			if (resolvedEntries.length === 0) return null;

			const now = Date.now();
			return await this.packResolvedEntries(user, kind, resolvedEntries.map(({ entry, user: resolvedUser }) => ({
				id: entry.id,
				createdAt: new Date(now - entry.index * 1000).toISOString(),
				user: resolvedUser,
			})), me);
		} catch (err) {
			this.logger.warn(`Failed to fetch remote ${kind} through ActivityPub for ${user.username}@${user.host}`, {
				e: err,
			});
			return null;
		}
	}

	private async collectApEntries(
		resolver: Resolver,
		firstPageUrl: string,
		collectionUrl: string,
		limit: number,
		cursor: ApCursor | null,
		inlineFirstPage?: IObject,
	): Promise<ApFollowListEntry[] | null> {
		const entries: ApFollowListEntry[] = [];
		let pageUrl: string | null = cursor?.pageUrl ?? firstPageUrl;
		let skip = cursor == null ? 0 : cursor.offset + 1;
		let index = cursor == null ? 0 : cursor.index + 1;

		for (let pageCount = 0; entries.length < limit && pageUrl != null && pageCount < 10; pageCount++) {
			const page = inlineFirstPage != null && pageUrl === collectionUrl ? inlineFirstPage : await resolver.resolve(pageUrl);
			const pageRecord = page as unknown as Record<string, unknown>;
			const rawItems = pageRecord.orderedItems ?? pageRecord.items;
			const items = Array.isArray(rawItems) ? rawItems : rawItems == null ? [] : [rawItems];

			for (; skip < items.length && entries.length < limit; skip++, index++) {
				const actorUri = this.extractApUrl(items[skip]);
				if (actorUri == null) continue;

				entries.push({
					id: this.encodeApCursor({ collectionUrl, pageUrl, offset: skip, index }),
					index,
					actorUri,
				});
			}
			skip = 0;

			const nextPageUrl = this.extractApUrl(pageRecord.next);
			pageUrl = nextPageUrl != null && this.isSameOrigin(nextPageUrl, firstPageUrl) ? nextPageUrl : null;
		}

		return entries;
	}

	private async packResolvedEntries(
		user: MiRemoteUser,
		kind: RemoteFollowListKind,
		entries: ResolvedFollowListEntry[],
		me?: { id: MiUser['id'] } | null,
	): Promise<Packed<'Following'>[]> {
		const packedUsers = await this.userEntityService.packMany(entries.map(({ user }) => user), me, {
			schema: 'UserDetailedNotMe',
		});
		const packedUserMap = new Map(packedUsers.map(packed => [packed.id, packed]));

		return entries.flatMap(({ id, createdAt, user: resolvedUser }) => {
			const packedUser = packedUserMap.get(resolvedUser.id);
			if (packedUser == null) return [];

			return [{
				id,
				createdAt,
				followeeId: kind === 'following' ? resolvedUser.id : user.id,
				followerId: kind === 'following' ? user.id : resolvedUser.id,
				...(kind === 'following' ? { followee: packedUser } : { follower: packedUser }),
			} as Packed<'Following'>];
		});
	}

	private async resolveUserReference(reference: RemoteUserReference): Promise<MiUser | null> {
		const usernameLower = reference.username.toLowerCase();

		if (this.utilityService.isSelfHost(reference.host)) {
			return await this.usersRepository.findOneBy({ usernameLower, host: IsNull() });
		}

		const existing = await this.usersRepository.findOneBy({ usernameLower, host: reference.host });
		if (existing != null) return existing;

		const cacheKey = `${usernameLower}@${reference.host}`;
		if (this.isResolutionFailureCached(cacheKey)) return null;

		try {
			const resolved = await this.remoteUserResolveService.resolveUser(reference.username, reference.host);
			this.resolutionFailures.delete(cacheKey);
			return resolved;
		} catch (_) {
			this.cacheResolutionFailure(cacheKey);
			return null;
		}
	}

	private async resolveApActor(uri: string): Promise<MiUser | null> {
		const cacheKey = `uri:${uri}`;
		if (this.isResolutionFailureCached(cacheKey)) return null;

		try {
			const resolved = await this.apPersonService.resolvePerson(uri);
			this.resolutionFailures.delete(cacheKey);
			return resolved;
		} catch (_) {
			this.cacheResolutionFailure(cacheKey);
			return null;
		}
	}

	private isResolutionFailureCached(cacheKey: string): boolean {
		const failureExpiresAt = this.resolutionFailures.get(cacheKey);
		if (failureExpiresAt == null) return false;
		if (failureExpiresAt > Date.now()) return true;
		this.resolutionFailures.delete(cacheKey);
		return false;
	}

	private cacheResolutionFailure(cacheKey: string): void {
		if (this.resolutionFailures.size >= 1000) this.resolutionFailures.clear();
		this.resolutionFailures.set(cacheKey, Date.now() + 5 * 60 * 1000);
	}

	private normalizeEntry(item: unknown, kind: RemoteFollowListKind): RemoteFollowListEntry | null {
		if (!isObjectRecord(item)) return null;
		if (typeof item.id !== 'string' || !/^[a-zA-Z0-9]+$/.test(item.id)) return null;

		const createdAtDate = typeof item.createdAt === 'string' ? new Date(item.createdAt) : null;
		const createdAt = createdAtDate != null && !Number.isNaN(createdAtDate.getTime())
			? createdAtDate.toISOString()
			: new Date().toISOString();
		const user = item[kind === 'following' ? 'followee' : 'follower'];
		if (!isObjectRecord(user)) return null;

		return { id: item.id, createdAt, user };
	}

	private normalizeUserReference(value: unknown, originHost: string): RemoteUserReference | null {
		if (!isObjectRecord(value)) return null;
		if (typeof value.username !== 'string' || value.username.length > 128 || !/^\w([\w-.]*\w)?$/.test(value.username)) return null;

		// リモートサーバーから見たローカルユーザーは host:null で返る。
		// ここで null のまま扱うと自サーバーのローカルユーザーと混線するため、必ず取得元ホストへ付け替える。
		const rawHost = value.host == null ? originHost : value.host;
		if (typeof rawHost !== 'string' || rawHost.length === 0 || rawHost.length > 128) return null;

		const host = this.utilityService.toPuny(rawHost);
		if (host.length === 0 || !this.utilityService.isFederationAllowedHost(host)) return null;

		return { username: value.username, host };
	}

	private extractApUrl(value: unknown): string | null {
		const raw = typeof value === 'string'
			? value
			: isObjectRecord(value) && typeof value.id === 'string'
				? value.id
				: isObjectRecord(value) && typeof value.href === 'string'
					? value.href
					: null;
		if (raw == null || raw.length > 1024) return null;

		try {
			const url = new URL(raw);
			if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username !== '' || url.password !== '' || url.hash !== '') return null;
			return url.href;
		} catch (_) {
			return null;
		}
	}

	private isSameOrigin(a: string, b: string): boolean {
		try {
			return new URL(a).origin === new URL(b).origin;
		} catch (_) {
			return false;
		}
	}

	private encodeApiCursor(rowId: string): string {
		return Buffer.from(JSON.stringify({
			v: 1,
			t: 'api',
			r: rowId,
		}), 'utf8').toString('hex');
	}

	private decodeApiCursor(id: string): string | null {
		if (!/^[0-9a-f]{20,1000}$/.test(id)) return null;

		try {
			const payload = JSON.parse(Buffer.from(id, 'hex').toString('utf8')) as unknown;
			if (!isObjectRecord(payload)) return null;
			if (payload.v !== 1 || payload.t !== 'api' || typeof payload.r !== 'string') return null;
			if (!/^[a-zA-Z0-9]+$/.test(payload.r)) return null;
			return payload.r;
		} catch (_) {
			return null;
		}
	}

	private encodeApCursor(cursor: ApCursor): string {
		const index = Math.min(cursor.index, 0xfffffffe);
		const orderKey = (0xffffffff - index).toString(16).padStart(8, '0');
		const payload = Buffer.from(JSON.stringify({
			c: cursor.collectionUrl,
			u: cursor.pageUrl,
			o: cursor.offset,
			i: index,
		}), 'utf8').toString('hex');
		return `${orderKey}${payload}`;
	}

	private decodeApCursor(id: string): ApCursor | null {
		if (!/^[0-9a-f]{10,4400}$/.test(id)) return null;

		try {
			const payload = JSON.parse(Buffer.from(id.slice(8), 'hex').toString('utf8')) as unknown;
			if (!isObjectRecord(payload)) return null;
			if (typeof payload.c !== 'string' || typeof payload.u !== 'string' || typeof payload.o !== 'number' || typeof payload.i !== 'number') return null;
			if (!Number.isSafeInteger(payload.o) || payload.o < 0) return null;
			if (!Number.isInteger(payload.i) || payload.i < 0 || payload.i > 0xfffffffe) return null;

			const collectionUrl = this.extractApUrl(payload.c);
			const pageUrl = this.extractApUrl(payload.u);
			if (collectionUrl == null || pageUrl == null) return null;

			return { collectionUrl, pageUrl, offset: payload.o, index: payload.i };
		} catch (_) {
			return null;
		}
	}

	private getOrigin(user: MiRemoteUser): string | null {
		try {
			const origin = new URL(user.uri).origin;
			return origin.startsWith('http') ? origin : null;
		} catch (_) {
			try {
				return new URL(`https://${user.host}`).origin;
			} catch (_) {
				return null;
			}
		}
	}

	private extractUserIdFromActorUri(user: MiRemoteUser): string | null {
		try {
			const pathname = new URL(user.uri).pathname;
			const match = pathname.match(/^\/users\/([a-zA-Z0-9]+)\/?$/);
			return match?.[1] ?? null;
		} catch (_) {
			return null;
		}
	}

	private async fetchRemoteUserId(user: MiRemoteUser, origin: string): Promise<string | null> {
		const fromActorUri = this.extractUserIdFromActorUri(user);
		if (fromActorUri != null) return fromActorUri;

		const response = await this.postApi(origin, '/api/users/show', {
			username: user.username,
			host: null,
		});

		if (!isObjectRecord(response) || typeof response.id !== 'string' || !/^[a-zA-Z0-9]+$/.test(response.id)) {
			return null;
		}
		return response.id;
	}

	private async postApi(origin: string, path: string, body: Record<string, unknown>): Promise<unknown> {
		const res = await this.httpRequestService.send(new URL(path, origin).toString(), {
			method: 'POST',
			headers: {
				Accept: 'application/json',
				'Content-Type': 'application/json',
			},
			body: JSON.stringify(body),
			timeout: 10000,
			size: 10 * 1024 * 1024,
		}, {
			throwErrorWhenResponseNotOk: false,
		});

		return await res.json();
	}
}
