/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { setTimeout } from 'node:timers/promises';
import * as Redis from 'ioredis';
import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import { In } from 'typeorm';
import { ReplyError } from 'ioredis';
import { DI } from '@/di-symbols.js';
import type { NotificationRecordsRepository, UsersRepository } from '@/models/_.js';
import type { MiUser } from '@/models/User.js';
import type { MiNotification } from '@/models/Notification.js';
import { bindThis } from '@/decorators.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { PushNotificationService } from '@/core/PushNotificationService.js';
import { NotificationEntityService } from '@/core/entities/NotificationEntityService.js';
import { IdService } from '@/core/IdService.js';
import { CacheService } from '@/core/CacheService.js';
import type { Config } from '@/config.js';
import { UserListService } from '@/core/UserListService.js';
import { MetaService } from '@/core/MetaService.js';
import { FilterUnionByProperty, groupedNotificationTypes, obsoleteNotificationTypes } from '@/types.js';
import { trackPromise } from '@/misc/promise-tracker.js';
// import { escapeHtml } from '@/misc/escape-html.js';

@Injectable()
export class NotificationService implements OnApplicationShutdown {
	#shutdownController = new AbortController();

	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.redis)
		private redisClient: Redis.Redis,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.notificationRecordsRepository)
		private notificationRecordsRepository: NotificationRecordsRepository,

		private notificationEntityService: NotificationEntityService,
		private idService: IdService,
		private globalEventService: GlobalEventService,
		private pushNotificationService: PushNotificationService,
		private cacheService: CacheService,
		private userListService: UserListService,
		private metaService: MetaService,
	) {
	}

	@bindThis
	private async isPersistToDbEnabled(): Promise<boolean> {
		if (this.config.notificationsPersistToDb != null) {
			return this.config.notificationsPersistToDb;
		}
		const meta = await this.metaService.fetch();
		return meta.persistNotificationsToDb;
	}

	/**
	 * 通知の全削除が実行された時刻 (ms)。全削除との競合で、削除済みの通知を
	 * DB に書き戻さないためのウォーターマーク。読めない場合は無しとして扱う
	 */
	@bindThis
	private async getNotificationFlushedAt(userId: MiUser['id']): Promise<number | null> {
		try {
			const raw = await this.redisClient.get(`notificationTimelineFlushedAt:${userId}`);
			if (raw == null) return null;
			const parsed = Number(raw);
			return Number.isFinite(parsed) ? parsed : null;
		} catch {
			return null;
		}
	}

	@bindThis
	private async persistNotificationRecord(notifieeId: MiUser['id'], notification: MiNotification): Promise<void> {
		// 並行する backfill が同じ通知を先に取り込みうるため冪等にする。
		// 全削除のウォーターマークより古い通知は削除済みとみなして書き戻さない
		const insertRecord = async () => {
			const createdAtMs = new Date(notification.createdAt).getTime();
			const flushedAt = await this.getNotificationFlushedAt(notifieeId);
			if (flushedAt != null && createdAtMs <= flushedAt) {
				// 削除済みの通知。書き込まないだけでなく、競合で残った行があれば消し直す
				// (消し直しをしないと、削除に失敗した場合の再試行でも早期 return になり残り続ける)
				await this.notificationRecordsRepository.delete({ notifieeId, id: notification.id });
				return;
			}
			await this.notificationRecordsRepository.createQueryBuilder()
				.insert()
				.values({
					id: notification.id,
					notifieeId,
					type: notification.type,
					createdAt: new Date(notification.createdAt),
					data: notification,
				})
				.orIgnore()
				.execute();
			// ウォーターマーク確認後に全削除が走った場合、insert が DB 側の DELETE より後に
			// 着地して削除済み通知が残りうる。挿入後に再確認して、マークより古ければ消し直す。
			// (DELETE が insert より後に実行されるケースでは DB 側の DELETE が消すので問題ない)
			const flushedAtAfter = await this.getNotificationFlushedAt(notifieeId);
			if (flushedAtAfter != null && createdAtMs <= flushedAtAfter) {
				await this.notificationRecordsRepository.delete({ notifieeId, id: notification.id });
			}
		};

		try {
			await insertRecord();
		} catch (err) {
			// 永続化の失敗で通知本体の作成を失敗させない。
			// 一過性の障害なら数秒後の再挿入で回復し、それも駄目なら backfill をやり直せるようフラグを消す。
			// 即時にフラグを消すと並行する backfill の完了フラグと競合し得るため、遅延させる
			console.error(err);
			setTimeout(5000, undefined, { signal: this.#shutdownController.signal }).then(async () => {
				try {
					await insertRecord();
				} catch (retryErr) {
					console.error(retryErr);
					try {
						await this.redisClient.del(`notificationTimelineBackfilled:${notifieeId}`);
					} catch {
						// Redis が落ちている場合は次回の読み書き時の backfill 判定に委ねる
					}
				}
			}, () => { /* aborted, ignore it */ });
		}
	}

	/**
	 * 永続化が有効なとき、Redis Stream にだけ残っている通知 (有効化前や無効期間中のもの)
	 * を DB へ一度だけコピーする。冪等なので Redis のデータ喪失でフラグが消えても安全。
	 */
	@bindThis
	private async backfillPersistedNotifications(userId: MiUser['id']): Promise<void> {
		const flagKey = `notificationTimelineBackfilled:${userId}`;
		if ((await this.redisClient.get(flagKey)) === '1') return;

		try {
			const entries = await this.redisClient.xrevrange(
				`notificationTimeline:${userId}`,
				'+',
				'-',
			);

			if (entries.length > 0) {
				// 全削除と競合した場合、ウォーターマークより古い (≒ 削除済みの) 通知は書き戻さない
				const flushedAt = await this.getNotificationFlushedAt(userId);
				const allRows = entries.map(([, fields]) => {
					const notification = JSON.parse(fields[1]) as MiNotification;
					return {
						id: notification.id,
						notifieeId: userId,
						type: notification.type,
						createdAt: new Date(notification.createdAt),
						data: notification,
					};
				});
				const rows = allRows.filter(row => flushedAt == null || row.createdAt.getTime() > flushedAt);

				// PostgreSQL のバインドパラメータ上限 (65535) を踏まないよう分割する
				for (let i = 0; i < rows.length; i += 500) {
					await this.notificationRecordsRepository.createQueryBuilder()
						.insert()
						.values(rows.slice(i, i + 500))
						.orIgnore()
						.execute();
				}

				// マークより古い通知は削除済み扱いなので、書き戻さないだけでなく
				// 競合で残った行があれば消し直す。取り込み中に全削除が走った場合に備え、
				// 挿入後の時点のマークで判定する (DELETE が insert より後なら DB 側の DELETE が消す)
				const flushedAtAfter = await this.getNotificationFlushedAt(userId);
				if (flushedAtAfter != null) {
					const staleIds = allRows.filter(row => row.createdAt.getTime() <= flushedAtAfter).map(row => row.id);
					if (staleIds.length > 0) {
						await this.notificationRecordsRepository.delete({ notifieeId: userId, id: In(staleIds) });
					}
				}
			}

			// TTL 付きにして、万が一フラグの整合性が壊れても自己修復するようにする
			await this.redisClient.set(flagKey, '1', 'EX', 60 * 60 * 24);
		} catch (err) {
			// backfill の失敗で通知の読み書きを失敗させない
			console.error(err);
		}
	}

	@bindThis
	public async readAllNotification(
		userId: MiUser['id'],
		force = false,
	) {
		const latestReadNotificationId = await this.redisClient.get(`latestReadNotification:${userId}`);

		const latestNotificationIdsRes = await this.redisClient.xrevrange(
			`notificationTimeline:${userId}`,
			'+',
			'-',
			'COUNT', 1);
		const latestNotificationId = latestNotificationIdsRes[0]?.[0];

		if (latestNotificationId == null) return;

		this.redisClient.set(`latestReadNotification:${userId}`, latestNotificationId);

		if (force || latestReadNotificationId == null || (latestReadNotificationId < latestNotificationId)) {
			return this.postReadAllNotifications(userId);
		}
	}

	@bindThis
	private postReadAllNotifications(userId: MiUser['id']) {
		this.globalEventService.publishMainStream(userId, 'readAllNotifications');
		this.pushNotificationService.pushNotification(userId, 'readAllNotifications', undefined);
	}

	@bindThis
	public createNotification<T extends MiNotification['type']>(
		notifieeId: MiUser['id'],
		type: T,
		data: Omit<FilterUnionByProperty<MiNotification, 'type', T>, 'type' | 'id' | 'createdAt' | 'notifierId'>,
		notifierId?: MiUser['id'] | null,
	) {
		trackPromise(
			this.#createNotificationInternal(notifieeId, type, data, notifierId),
		);
	}

	async #createNotificationInternal<T extends MiNotification['type']>(
		notifieeId: MiUser['id'],
		type: T,
		data: Omit<FilterUnionByProperty<MiNotification, 'type', T>, 'type' | 'id' | 'createdAt' | 'notifierId'>,
		notifierId?: MiUser['id'] | null,
	): Promise<MiNotification | null> {
		const profile = await this.cacheService.userProfileCache.fetch(notifieeId);

		// 古いMisskeyバージョンのキャッシュが残っている可能性がある
		// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
		const recieveConfig = (profile.notificationRecieveConfig ?? {})[type];
		if (recieveConfig?.type === 'never') {
			return null;
		}

		if (notifierId) {
			if (notifieeId === notifierId) {
				return null;
			}

			const mutings = await this.cacheService.userMutingsCache.fetch(notifieeId);
			if (mutings.has(notifierId)) {
				return null;
			}

			if (recieveConfig?.type === 'following') {
				const isFollowing = await this.cacheService.userFollowingsCache.fetch(notifieeId).then(followings => Object.hasOwn(followings, notifierId));
				if (!isFollowing) {
					return null;
				}
			} else if (recieveConfig?.type === 'follower') {
				const isFollower = await this.cacheService.userFollowingsCache.fetch(notifierId).then(followings => Object.hasOwn(followings, notifieeId));
				if (!isFollower) {
					return null;
				}
			} else if (recieveConfig?.type === 'mutualFollow') {
				const [isFollowing, isFollower] = await Promise.all([
					this.cacheService.userFollowingsCache.fetch(notifieeId).then(followings => Object.hasOwn(followings, notifierId)),
					this.cacheService.userFollowingsCache.fetch(notifierId).then(followings => Object.hasOwn(followings, notifieeId)),
				]);
				if (!(isFollowing && isFollower)) {
					return null;
				}
			} else if (recieveConfig?.type === 'followingOrFollower') {
				const [isFollowing, isFollower] = await Promise.all([
					this.cacheService.userFollowingsCache.fetch(notifieeId).then(followings => Object.hasOwn(followings, notifierId)),
					this.cacheService.userFollowingsCache.fetch(notifierId).then(followings => Object.hasOwn(followings, notifieeId)),
				]);
				if (!isFollowing && !isFollower) {
					return null;
				}
			} else if (recieveConfig?.type === 'list') {
				const isMember = await this.userListService.membersCache.fetch(recieveConfig.userListId).then(members => members.has(notifierId));
				if (!isMember) {
					return null;
				}
			}
		}

		// MAXLEN で古い通知が切り捨てられる前に、Redis にだけ残っている通知を DB へ取り込む。
		// xadd より先に行わないと、有効化直後の書き込みで未取り込みの通知が失われる
		const persistToDb = await this.isPersistToDbEnabled();
		if (persistToDb) {
			await this.backfillPersistedNotifications(notifieeId);
		}

		const createdAt = new Date();
		let notification: FilterUnionByProperty<MiNotification, 'type', T>;
		let redisId: string;

		do {
			notification = {
				id: this.idService.gen(),
				createdAt,
				type: type,
				...(notifierId ? {
					notifierId,
				} : {}),
				...data,
			} as unknown as FilterUnionByProperty<MiNotification, 'type', T>;

			try {
				redisId = (await this.redisClient.xadd(
					`notificationTimeline:${notifieeId}`,
					'MAXLEN', '~', this.config.perUserNotificationsMaxCount.toString(),
					this.toXListId(notification.id),
					'data', JSON.stringify(notification)))!;
			} catch (e) {
				// The ID specified in XADD is equal or smaller than the target stream top item で失敗することがあるのでリトライ
				if (e instanceof ReplyError) continue;
				throw e;
			}

			break;
			// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
		} while (true);

		if (persistToDb) {
			await this.persistNotificationRecord(notifieeId, notification);
		} else {
			// 無効期間中の通知は DB に入らないので、再有効化時に backfill し直せるようフラグを消す
			await this.redisClient.del(`notificationTimelineBackfilled:${notifieeId}`);
		}

		const packed = await this.notificationEntityService.pack(notification, notifieeId, {});

		if (packed == null) return null;

		// Publish notification event
		this.globalEventService.publishMainStream(notifieeId, 'notification', packed);

		// 2秒経っても(今回作成した)通知が既読にならなかったら「未読の通知がありますよ」イベントを発行する
		// テスト通知の場合は即時発行
		const interval = notification.type === 'test' ? 0 : 2000;
		setTimeout(interval, 'unread notification', { signal: this.#shutdownController.signal }).then(async () => {
			const latestReadNotificationId = await this.redisClient.get(`latestReadNotification:${notifieeId}`);
			if (latestReadNotificationId && (latestReadNotificationId >= redisId)) return;

			this.globalEventService.publishMainStream(notifieeId, 'unreadNotification', packed);
			this.pushNotificationService.pushNotification(notifieeId, 'notification', packed);

			if (type === 'follow') this.emailNotificationFollow(notifieeId, await this.usersRepository.findOneByOrFail({ id: notifierId! }));
			if (type === 'unfollow') this.emailNotificationUnFollow(notifieeId, await this.usersRepository.findOneByOrFail({ id: notifierId! }));
			if (type === 'receiveFollowRequest') this.emailNotificationReceiveFollowRequest(notifieeId, await this.usersRepository.findOneByOrFail({ id: notifierId! }));
			if (type === 'blocked') this.emailNotificationBlocked(notifieeId, await this.usersRepository.findOneByOrFail({ id: notifierId! }));
			if (type === 'unblocked') this.emailNotificationUnBlocked(notifieeId, await this.usersRepository.findOneByOrFail({ id: notifierId! }));
		}, () => { /* aborted, ignore it */ });

		return notification;
	}

	// TODO
	//const locales = await import('i18n');

	// TODO: locale ファイルをクライアント用とサーバー用で分けたい

	@bindThis
	private async emailNotificationFollow(userId: MiUser['id'], follower: MiUser) {
		/*
		const userProfile = await UserProfiles.findOneByOrFail({ userId: userId });
		if (!userProfile.email || !userProfile.emailNotificationTypes.includes('follow')) return;
		const locale = locales[userProfile.lang ?? 'ja-JP'];
		const i18n = new I18n(locale);
		// TODO: render user information html
		const body = `${follower.name} (@${Acct.toString(follower)})`;
		sendEmail(userProfile.email, i18n.t('_email._follow.title'), escapeHtml(body), body);
		*/
	}

	@bindThis
	private async emailNotificationUnFollow(userId: MiUser['id'], follower: MiUser) {
		/*
		const userProfile = await UserProfiles.findOneByOrFail({ userId: userId });
		if (!userProfile.email || !userProfile.emailNotificationTypes.includes('unfollow')) return;
		const locale = locales[userProfile.lang ?? 'ja-JP'];
		const i18n = new I18n(locale);
		// TODO: render user information html
		sendEmail(userProfile.email, i18n.t('_email._unfollow.title'), `${follower.name} (@${Acct.toString(follower)})`, `${follower.name} (@${Acct.toString(follower)})`);
		*/
	}

	@bindThis
	private async emailNotificationReceiveFollowRequest(userId: MiUser['id'], follower: MiUser) {
		/*
		const userProfile = await UserProfiles.findOneByOrFail({ userId: userId });
		if (!userProfile.email || !userProfile.emailNotificationTypes.includes('receiveFollowRequest')) return;
		const locale = locales[userProfile.lang ?? 'ja-JP'];
		const i18n = new I18n(locale);
		// TODO: render user information html
		const body = `${follower.name} (@${Acct.toString(follower)})`;
		sendEmail(userProfile.email, i18n.t('_email._receiveFollowRequest.title'), escapeHtml(body), body);
		*/
	}

	@bindThis
	private async emailNotificationBlocked(userId: MiUser['id'], blocker: MiUser) {
		/* メール通知の実装時に使用
			const userProfile = await UserProfiles.findOneByOrFail({ userId: userId });
			if (!userProfile.email || !userProfile.emailNotificationTypes.includes('blocked')) return;
			const locale = locales[userProfile.lang ?? 'ja-JP'];
			const i18n = new I18n(locale);
			// TODO: render user information html
			sendEmail(userProfile.email, i18n.t('_email._blocked.title'), `${blocker.name} (@${Acct.toString(blocker)})`, `${blocker.name} (@${Acct.toString(blocker)})`);
			*/
	}

	@bindThis
	private async emailNotificationUnBlocked(userId: MiUser['id'], blocker: MiUser) {
		/* メール通知の実装時に使用
			const userProfile = await UserProfiles.findOneByOrFail({ userId: userId });
			if (!userProfile.email || !userProfile.emailNotificationTypes.includes('unblocked')) return;
			const locale = locales[userProfile.lang ?? 'ja-JP'];
			const i18n = new I18n(locale);
			// TODO: render user information html
			sendEmail(userProfile.email, i18n.t('_email._unblocked.title'), `${blocker.name} (@${Acct.toString(blocker)})`, `${blocker.name} (@${Acct.toString(blocker)})`);
			*/
	}

	@bindThis
	public async flushAllNotifications(userId: MiUser['id']) {
		// 先にウォーターマークを立てておき、削除と並行して走っている backfill や
		// 通知作成が、削除済みの通知を DB に書き戻さないようにする。
		// 書き込みに失敗しても全削除自体は実行する (マーク無し = 従来通りの挙動に戻るだけ)
		try {
			await this.redisClient.set(`notificationTimelineFlushedAt:${userId}`, Date.now().toString());
		} catch (err) {
			console.error(err);
		}
		await Promise.all([
			this.redisClient.del(`notificationTimeline:${userId}`),
			this.redisClient.del(`latestReadNotification:${userId}`),
			this.notificationRecordsRepository.delete({ notifieeId: userId }),
		]);
		this.globalEventService.publishMainStream(userId, 'notificationFlushed');
	}

	@bindThis
	public dispose(): void {
		this.#shutdownController.abort();
	}

	private toXListId(id: string): string {
		const { date, additional } = this.idService.parseFull(id);
		// Redis Stream sequenceはunit64制約があるため、収まらない場合は下位64bitを取る
		return date.toString() + '-' + BigInt.asUintN(64, additional).toString();
	}

	@bindThis
	public async getNotifications(
		userId: MiUser['id'],
		{
			sinceId,
			untilId,
			limit = 20,
			includeTypes,
			excludeTypes,
		}: {
			sinceId?: string,
			untilId?: string,
			limit?: number,
			// any extra types are allowed, those are no-op
			includeTypes?: (MiNotification['type'] | string)[],
			excludeTypes?: (MiNotification['type'] | string)[],
		},
	): Promise<MiNotification[]> {
		if (!(await this.isPersistToDbEnabled())) {
			return await this.getNotificationsFromRedis(userId, {
				sinceId, untilId, limit, includeTypes, excludeTypes,
			});
		}

		// 永続化が有効な場合は DB を正とする。
		// Redis の部分喪失やスナップショット復旧で内容が食い違っても影響を受けない。
		await this.backfillPersistedNotifications(userId);

		return await this.getNotificationsFromDb(userId, {
			sinceId, untilId, limit, includeTypes, excludeTypes,
		});
	}

	@bindThis
	private async getNotificationsFromRedis(
		userId: MiUser['id'],
		{
			sinceId,
			untilId,
			limit = 20,
			includeTypes,
			excludeTypes,
		}: {
			sinceId?: string,
			untilId?: string,
			limit?: number,
			includeTypes?: (MiNotification['type'] | string)[],
			excludeTypes?: (MiNotification['type'] | string)[],
		},
	): Promise<MiNotification[]> {
		let sinceTime = sinceId ? this.toXListId(sinceId) : null;
		let untilTime = untilId ? this.toXListId(untilId) : null;

		const result: MiNotification[] = [];
		for (; ;) {
			let notificationsRes: [id: string, fields: string[]][];

			// sinceidのみの場合は古い順、そうでない場合は新しい順。 QueryService.makePaginationQueryも参照
			if (sinceTime && !untilTime) {
				notificationsRes = await this.redisClient.xrange(
					`notificationTimeline:${userId}`,
					'(' + sinceTime,
					'+',
					'COUNT', limit);
			} else {
				notificationsRes = await this.redisClient.xrevrange(
					`notificationTimeline:${userId}`,
					untilTime ? '(' + untilTime : '+',
					sinceTime ? '(' + sinceTime : '-',
					'COUNT', limit);
			}

			if (notificationsRes.length === 0) {
				return result;
			}

			let notifications = notificationsRes.map(x => JSON.parse(x[1][1])) as MiNotification[];

			if (includeTypes && includeTypes.length > 0) {
				notifications = notifications.filter(notification => includeTypes.includes(notification.type));
			} else if (excludeTypes && excludeTypes.length > 0) {
				notifications = notifications.filter(notification => !excludeTypes.includes(notification.type));
			}

			notifications = await this.notificationEntityService.filterValidNotifier(notifications, userId);
			result.push(...notifications);

			if (result.length >= limit) {
				return result.slice(0, limit);
			}
			if (notificationsRes.length < limit) {
				return result;
			}

			// フィルタしたことで通知が不足した場合、次のページを取得する
			if (sinceId && !untilId) {
				sinceTime = notificationsRes[notificationsRes.length - 1][0];
			} else {
				untilTime = notificationsRes[notificationsRes.length - 1][0];
			}
		}
	}

	@bindThis
	private async getNotificationsFromDb(
		userId: MiUser['id'],
		{
			sinceId,
			untilId,
			limit = 20,
			includeTypes,
			excludeTypes,
		}: {
			sinceId?: string,
			untilId?: string,
			limit?: number,
			includeTypes?: (MiNotification['type'] | string)[],
			excludeTypes?: (MiNotification['type'] | string)[],
		},
	): Promise<MiNotification[]> {
		// sinceidのみの場合は古い順(新しい方向)。 QueryService.makePaginationQueryも参照
		const forward = sinceId != null && untilId == null;

		const result: MiNotification[] = [];
		let cursor: string | undefined = forward ? sinceId : untilId;

		for (; ;) {
			const query = this.notificationRecordsRepository.createQueryBuilder('record')
				.where('record."notifieeId" = :userId', { userId })
				.orderBy('record.id', forward ? 'ASC' : 'DESC')
				.limit(limit);

			if (forward) {
				if (cursor) query.andWhere('record.id > :cursor', { cursor });
			} else {
				if (cursor) query.andWhere('record.id < :cursor', { cursor });
				if (sinceId) query.andWhere('record.id > :sinceId', { sinceId });
			}

			if (includeTypes && includeTypes.length > 0) {
				query.andWhere('record.type IN (:...includeTypes)', { includeTypes });
			} else if (excludeTypes && excludeTypes.length > 0) {
				query.andWhere('record.type NOT IN (:...excludeTypes)', { excludeTypes });
			}

			const records = await query.getMany();

			if (records.length === 0) {
				return result;
			}

			let notifications = records.map(record => record.data);

			notifications = await this.notificationEntityService.filterValidNotifier(notifications, userId);
			result.push(...notifications);

			if (result.length >= limit) {
				return result.slice(0, limit);
			}
			if (records.length < limit) {
				return result;
			}

			cursor = records[records.length - 1].id;
		}
	}

	@bindThis
	public onApplicationShutdown(signal?: string | undefined): void {
		this.dispose();
	}
}
