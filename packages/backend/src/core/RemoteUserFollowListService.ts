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
	) {
		this.logger = this.loggerService.getLogger('remote-follow-list');
	}

	/**
	 * リモートサーバーの Misskey 互換 API から following/followers を取得し、
	 * 一覧に含まれるユーザーをこのサーバー側のユーザーとして解決して返す。
	 * 互換 API を持たない・公開されていない・通信に失敗した場合は null を返し、
	 * 呼び出し側が従来どおりローカルに federation 済みの部分集合へフォールバックする。
	 */
	@bindThis
	public async fetch(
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
			if (entries.length === 0) return [];

			const limitResolve = promiseLimit<{ entry: RemoteFollowListEntry; user: MiUser } | null>(4);
			const resolvedEntries = (await Promise.all(entries.map(entry => limitResolve(async () => {
				const reference = this.normalizeUserReference(entry.user, user.host);
				if (reference == null) return null;

				const resolvedUser = await this.resolveUserReference(reference);
				return resolvedUser == null ? null : { entry, user: resolvedUser };
			})))).filter((entry): entry is { entry: RemoteFollowListEntry; user: MiUser } => entry != null);

			if (resolvedEntries.length === 0) return null;

			const packedUsers = await this.userEntityService.packMany(resolvedEntries.map(({ user }) => user), me, {
				schema: 'UserDetailedNotMe',
			});
			const packedUserMap = new Map(packedUsers.map(packed => [packed.id, packed]));

			return resolvedEntries.flatMap(({ entry, user: resolvedUser }) => {
				const packedUser = packedUserMap.get(resolvedUser.id);
				if (packedUser == null) return [];

				return [{
					id: entry.id,
					createdAt: entry.createdAt,
					followeeId: kind === 'following' ? resolvedUser.id : user.id,
					followerId: kind === 'following' ? user.id : resolvedUser.id,
					...(kind === 'following' ? { followee: packedUser } : { follower: packedUser }),
				} as Packed<'Following'>];
			});
		} catch (err) {
			this.logger.warn(`Failed to fetch remote ${kind} for ${user.username}@${user.host}`, {
				e: err,
			});
			return null;
		}
	}

	private async resolveUserReference(reference: RemoteUserReference): Promise<MiUser | null> {
		const usernameLower = reference.username.toLowerCase();

		if (this.utilityService.isSelfHost(reference.host)) {
			return await this.usersRepository.findOneBy({ usernameLower, host: IsNull() });
		}

		const existing = await this.usersRepository.findOneBy({ usernameLower, host: reference.host });
		if (existing != null) return existing;

		const cacheKey = `${usernameLower}@${reference.host}`;
		const failureExpiresAt = this.resolutionFailures.get(cacheKey);
		if (failureExpiresAt != null) {
			if (failureExpiresAt > Date.now()) return null;
			this.resolutionFailures.delete(cacheKey);
		}

		try {
			const resolved = await this.remoteUserResolveService.resolveUser(reference.username, reference.host);
			this.resolutionFailures.delete(cacheKey);
			return resolved;
		} catch (_) {
			if (this.resolutionFailures.size >= 1000) this.resolutionFailures.clear();
			this.resolutionFailures.set(cacheKey, Date.now() + 5 * 60 * 1000);
			return null;
		}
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
		});

		return await res.json();
	}
}
