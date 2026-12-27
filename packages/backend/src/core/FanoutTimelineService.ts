/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { IdService } from '@/core/IdService.js';

export type FanoutTimelineName = (
	// home timeline
	| `homeTimeline:${string}`
	| `homeTimelineWithFiles:${string}` // only notes with files are included
	// local timeline
	| `localTimeline` // replies are not included
	| `localTimelineWithFiles` // only non-reply notes with files are included
	| `localTimelineWithReplies` // only replies are included
	| `localTimelineWithReplyTo:${string}` // Only replies to specific local user are included. Parameter is reply user id.

	// antenna
	| `antennaTimeline:${string}`

	// relay-delivered notes
	| `relayTimeline:${string}`

	// user timeline
	| `userTimeline:${string}` // replies are not included
	| `userTimelineWithFiles:${string}` // only non-reply notes with files are included
	| `userTimelineWithReplies:${string}` // only replies are included
	| `userTimelineWithChannel:${string}` // only channel notes are included, replies are included

	// user list timelines
	| `userListTimeline:${string}`
	| `userListTimelineWithFiles:${string}` // only notes with files are included

	// channel timelines
	| `channelTimeline:${string}` // replies are included

	// role timelines
	| `roleTimeline:${string}` // only public notes are included
);

// 明示的に外したノートの記録を保持する期間。
// antennas/notes の補完もこの期間より新しいノートしか走査しないため、
// 記録が消える頃には補完の対象からも外れている。両者はこの値で揃える
const REMOVED_IDS_TTL_MS = 1000 * 60 * 60 * 24 * 30;
export const ANTENNA_REMOVED_IDS_TTL_MS = REMOVED_IDS_TTL_MS;
// 1 つの TL で保持する「外したノート」の記録件数の上限
const REMOVED_IDS_MAX = 1000;

// アンテナTLからの除去と「外した」記録を 1 回の呼び出しで行う。
// 分けて実行すると、その間の読み取りが「リストにも記録にも無い」状態を見て補完がノートを復活させる。
// KEYS[1]=list キー / KEYS[2]=removed キー
// ARGV[1]=ノートid / ARGV[2]=スコア / ARGV[3]=上限件数 / ARGV[4]=TTL(ms)
const REMOVE_NOTE_FROM_ANTENNA_SCRIPT = `
redis.call('LREM', KEYS[1], 1, ARGV[1])
redis.call('ZADD', KEYS[2], ARGV[2], ARGV[1])
local count = redis.call('ZCARD', KEYS[2])
local max = tonumber(ARGV[3])
if count > max then
	redis.call('ZREMRANGEBYRANK', KEYS[2], 0, count - max - 1)
end
redis.call('PEXPIRE', KEYS[2], ARGV[4])
return count
`;

// リレー配送履歴は配送順ではなくノートIDの時刻順で最新 maxlen 件を保持する。
// 遅延配送が上限付近で続いても、リスト位置ではなくスコア順で切り捨てる対象を決める。
// KEYS[1]=zset キー / ARGV[1]=スコア / ARGV[2]=ノートid / ARGV[3]=上限件数
const PUSH_RELAY_TIMELINE_SCRIPT = `
local added = redis.call('ZADD', KEYS[1], ARGV[1], ARGV[2])
if added == 0 then
	return 0
end
local count = redis.call('ZCARD', KEYS[1])
local max = tonumber(ARGV[3])
if count > max then
	redis.call('ZREMRANGEBYRANK', KEYS[1], 0, count - max - 1)
end
if redis.call('ZSCORE', KEYS[1], ARGV[2]) then
	return 1
end
return 0
`;

@Injectable()
export class FanoutTimelineService {
	constructor(
		@Inject(DI.redisForTimelines)
		private redisForTimelines: Redis.Redis,

		private idService: IdService,
	) {
	}

	@bindThis
	public push(tl: FanoutTimelineName, id: string, maxlen: number, pipeline: Redis.ChainableCommander) {
		// リモートから遅れて届いた(もしくは後から追加された)投稿日時が古い投稿が追加されるとページネーション時に問題を引き起こすため、
		// 3分以内に投稿されたものでない場合、Redisにある最古のIDより新しい場合のみ追加する
		if (this.idService.parse(id).date.getTime() > Date.now() - 1000 * 60 * 3) {
			pipeline.lpush('list:' + tl, id);
			if (Math.random() < 0.1) { // 10%の確率でトリム
				pipeline.ltrim('list:' + tl, 0, maxlen - 1);
			}
		} else {
			// 末尾のIDを取得
			this.redisForTimelines.lindex('list:' + tl, -1).then(lastId => {
				if (lastId == null || (this.idService.parse(id).date.getTime() > this.idService.parse(lastId).date.getTime())) {
					this.redisForTimelines.lpush('list:' + tl, id);
				} else {
					Promise.resolve();
				}
			});
		}
	}

	@bindThis
	public async pushRelayImmediate(tl: `relayTimeline:${string}`, id: string, maxlen: number): Promise<boolean> {
		const result = await this.redisForTimelines.eval(
			PUSH_RELAY_TIMELINE_SCRIPT,
			1,
			this.timelineKey(tl),
			String(this.idService.parse(id).date.getTime()),
			id,
			String(maxlen),
		);
		return result === 1;
	}

	private isRelayTimeline(name: FanoutTimelineName): name is `relayTimeline:${string}` {
		return name.startsWith('relayTimeline:');
	}

	private timelineKey(name: FanoutTimelineName): string {
		return this.isRelayTimeline(name) ? 'zset:' + name : 'list:' + name;
	}

	@bindThis
	public async exists(name: FanoutTimelineName, id: string): Promise<boolean> {
		if (this.isRelayTimeline(name)) {
			return await this.redisForTimelines.zscore(this.timelineKey(name), id) != null;
		}
		return await this.redisForTimelines.lpos(this.timelineKey(name), id) != null;
	}

	@bindThis
	public get(name: FanoutTimelineName, untilId?: string | null, sinceId?: string | null) {
		if (untilId && sinceId) {
			return this.getAllIds(name)
				.then(ids => ids.filter(id => id < untilId && id > sinceId).sort((a, b) => a > b ? -1 : 1));
		} else if (untilId) {
			return this.getAllIds(name)
				.then(ids => ids.filter(id => id < untilId).sort((a, b) => a > b ? -1 : 1));
		} else if (sinceId) {
			return this.getAllIds(name)
				.then(ids => ids.filter(id => id > sinceId).sort((a, b) => a < b ? -1 : 1));
		} else {
			return this.getAllIds(name)
				.then(ids => ids.sort((a, b) => a > b ? -1 : 1));
		}
	}

	@bindThis
	public getMulti(name: FanoutTimelineName[], untilId?: string | null, sinceId?: string | null): Promise<string[][]> {
		const pipeline = this.redisForTimelines.pipeline();
		for (const n of name) {
			if (this.isRelayTimeline(n)) {
				pipeline.zrevrange(this.timelineKey(n), 0, -1);
			} else {
				pipeline.lrange(this.timelineKey(n), 0, -1);
			}
		}
		return pipeline.exec().then(res => {
			if (res == null) return [];
			const tls = res.map(r => r[1] as string[]);
			return tls.map(ids =>
				(untilId && sinceId)
					? ids.filter(id => id < untilId && id > sinceId).sort((a, b) => a > b ? -1 : 1)
					: untilId
						? ids.filter(id => id < untilId).sort((a, b) => a > b ? -1 : 1)
						: sinceId
							? ids.filter(id => id > sinceId).sort((a, b) => a < b ? -1 : 1)
							: ids.sort((a, b) => a > b ? -1 : 1),
			);
		});
	}

	private async getAllIds(name: FanoutTimelineName): Promise<string[]> {
		if (this.isRelayTimeline(name)) {
			return await this.redisForTimelines.zrevrange(this.timelineKey(name), 0, -1);
		}
		return await this.redisForTimelines.lrange(this.timelineKey(name), 0, -1);
	}

	@bindThis
	public purge(name: FanoutTimelineName) {
		if (this.isRelayTimeline(name)) {
			return this.redisForTimelines.del('list:' + name, this.timelineKey(name));
		}
		return this.redisForTimelines.del(this.timelineKey(name));
	}

	@bindThis
	public remove(name: FanoutTimelineName, id: string) {
		if (this.isRelayTimeline(name)) {
			return this.redisForTimelines.zrem(this.timelineKey(name), id);
		}
		return this.redisForTimelines.lrem(this.timelineKey(name), 1, id);
	}

	/**
	 * アンテナの TL からノートを外し、「外した」記録も残す。
	 * リストから消すだけだと、次に TL を読んだときに補完でノートが復活する。
	 * 除去と記録は 1 つの Lua スクリプトで原子的に行い、途中の状態を取得側に見せない。
	 */
	@bindThis
	public async removeNoteFromAntenna(name: FanoutTimelineName, id: string) {
		const result = await this.redisForTimelines.eval(
			REMOVE_NOTE_FROM_ANTENNA_SCRIPT,
			2,
			'list:' + name,
			'removed:' + name,
			id,
			String(Date.now()),
			String(REMOVED_IDS_MAX),
			String(REMOVED_IDS_TTL_MS),
		);
		if (result == null) throw new Error('Failed to remove note from antenna timeline');
	}

	/**
	 * 明示的に外されたノートの一覧を返す。
	 */
	@bindThis
	public async getRemovedIds(name: FanoutTimelineName): Promise<Set<string>> {
		const key = 'removed:' + name;
		// 多くのアンテナでは記録が無いので、空のときは一覧を取らない
		if (await this.redisForTimelines.exists(key) === 0) return new Set();
		const ids = await this.redisForTimelines.zrange(key, 0, -1);
		return new Set(ids);
	}

	/**
	 * 明示的に外したノートの記録を破棄する (アンテナ削除時など)。
	 */
	@bindThis
	public purgeRemoved(name: FanoutTimelineName) {
		return this.redisForTimelines.del('removed:' + name);
	}
}
