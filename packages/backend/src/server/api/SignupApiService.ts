/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import { CaptchaService } from '@/core/CaptchaService.js';
import { FastifyReplyError } from '@/misc/fastify-reply-error.js';
import { bindThis } from '@/decorators.js';
import { getIpHash } from '@/misc/get-ip-hash.js';
import type { Config } from '@/config.js';
import type { MiMeta } from '@/models/_.js';
import { SignupUsecaseService } from './signup/SignupUsecaseService.js';
import { SigninService } from './SigninService.js';
import { RateLimiterService } from './RateLimiterService.js';
import type { FastifyRequest, FastifyReply } from 'fastify';

type SignupRequestBody = {
	username: string;
	password: string;
	host?: string;
	invitationCode?: string;
	emailAddress?: string;
	reason?: string;
	'hcaptcha-response'?: string;
	'g-recaptcha-response'?: string;
	'turnstile-response'?: string;
	'm-captcha-response'?: string;
	'cap-response'?: string;
	'testcaptcha-response'?: string;
};

@Injectable()
export class SignupApiService {
	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.meta)
		private meta: MiMeta,

		private captchaService: CaptchaService,
		private signupUsecaseService: SignupUsecaseService,
		private signinService: SigninService,
		private rateLimiterService: RateLimiterService,
	) {
	}

	@bindThis
	public async signup(
		request: FastifyRequest<{ Body: SignupRequestBody }>,
		reply: FastifyReply,
	) {
		const body = request.body;

		// 生 Fastify ルートは endpoint-meta の limit を通らないため、
		// SigninApiService と同じ IP ベースのレート制限を明示的に適用する。
		if (await this.applyRateLimit('signup', request, reply)) return;

		await this.verifyCaptcha(body);

		const result = await this.signupUsecaseService.signup({ ...body, ip: request.ip, headers: request.headers });
		if (result.type === 'rejected') {
			reply.code(result.statusCode);
			return;
		}
		if (result.type === 'emailVerificationPending' || result.type === 'approvalPending') {
			reply.code(204);
			return;
		}
		return result.body;
	}

	@bindThis
	public async signupPending(request: FastifyRequest<{ Body: { code: string; } }>, reply: FastifyReply) {
		const body = request.body;

		// signup と同様に、生ルートは endpoint-meta の limit を通らないため
		// IP ベースのレート制限を明示的に適用する
		if (await this.applyRateLimit('signupPending', request, reply)) return;

		const code = body?.['code'];

		if (typeof code !== 'string') {
			reply.code(400);
			return;
		}

		try {
			const result = await this.signupUsecaseService.completePendingSignup(code, {
				ip: request.ip,
				headers: request.headers,
			});
			if (result.type === 'approvalPending') {
				return { pendingApproval: true };
			}

			return await this.signinService.signin(request, reply, result.account, { learnOnly: true });
		} catch (err) {
			if (err instanceof FastifyReplyError) throw err;
			throw new FastifyReplyError(400, typeof err === 'string' ? err : (err as Error).toString());
		}
	}

	private async applyRateLimit(key: 'signup' | 'signupPending', request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
		if (!this.config.enableIpRateLimit) return false;

		const rateLimit = await this.rateLimiterService.limit({ key, duration: 60 * 60 * 1000, max: 10, minInterval: 1000 }, getIpHash(request.ip));
		if (rateLimit == null) return false;

		reply.code(429);
		return true;
	}

	private async verifyCaptcha(body: SignupRequestBody): Promise<void> {
		// ただしテスト時はこの機構は障害となるため無効にする
		if (process.env.NODE_ENV === 'test') return;

		if (this.meta.enableHcaptcha && this.meta.hcaptchaSecretKey) {
			await this.captchaService.verifyHcaptcha(this.meta.hcaptchaSecretKey, body['hcaptcha-response']).catch(err => {
				throw new FastifyReplyError(400, err);
			});
		}

		if (this.meta.enableMcaptcha && this.meta.mcaptchaSecretKey && this.meta.mcaptchaSitekey && this.meta.mcaptchaInstanceUrl) {
			await this.captchaService.verifyMcaptcha(this.meta.mcaptchaSecretKey, this.meta.mcaptchaSitekey, this.meta.mcaptchaInstanceUrl, body['m-captcha-response']).catch(err => {
				throw new FastifyReplyError(400, err);
			});
		}

		if (this.meta.enableRecaptcha && this.meta.recaptchaSecretKey) {
			await this.captchaService.verifyRecaptcha(this.meta.recaptchaSecretKey, body['g-recaptcha-response']).catch(err => {
				throw new FastifyReplyError(400, err);
			});
		}

		if (this.meta.enableTurnstile && this.meta.turnstileSecretKey) {
			await this.captchaService.verifyTurnstile(this.meta.turnstileSecretKey, body['turnstile-response']).catch(err => {
				throw new FastifyReplyError(400, err);
			});
		}

		if (this.meta.enableCap && this.meta.capSecretKey && this.meta.capSiteKey && this.meta.capInstanceUrl) {
			await this.captchaService.verifyCap(this.meta.capSecretKey, this.meta.capSiteKey, this.meta.capInstanceUrl, body['cap-response']).catch(err => {
				throw new FastifyReplyError(400, err);
			});
		}

		if (this.meta.enableTestcaptcha) {
			await this.captchaService.verifyTestcaptcha(body['testcaptcha-response']).catch(err => {
				throw new FastifyReplyError(400, err);
			});
		}
	}
}
