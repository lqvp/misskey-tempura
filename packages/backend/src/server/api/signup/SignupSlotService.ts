/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { secureRndstr } from '@/misc/secure-rndstr.js';

const signupSlotRedisKey = 'signup:lastSignupAt';

@Injectable()
export class SignupSlotService {
	constructor(
		@Inject(DI.redis)
		private redisClient: Redis.Redis,
	) {
	}

	/**
	 * 登録スロットを NX + 期限付きで原子的に確保する。
	 * 予約値には一意トークンを保持し、後続処理が失敗した場合に
	 * 自分の予約であることを確認できたときだけ解除する。
	 */
	@bindThis
	public async reserve(secondsPerSignup: number): Promise<string | null> {
		const intervalMs = secondsPerSignup * 1000;
		const token = secureRndstr(16);
		const reserved = await this.redisClient.set(signupSlotRedisKey, token, 'PX', intervalMs, 'NX');
		return reserved == null ? null : token;
	}

	/**
	 * signup:lastSignupAt が自分の予約トークンのときだけ解除する。
	 * 他のリクエストが予約したマーカーを消さないためのガード。
	 */
	@bindThis
	public async releaseIfMine(token: string): Promise<void> {
		await this.redisClient.eval(
			'if redis.call(\'get\', KEYS[1]) == ARGV[1] then return redis.call(\'del\', KEYS[1]) end return 0',
			1, signupSlotRedisKey, token,
		);
	}
}
