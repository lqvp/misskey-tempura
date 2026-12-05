/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { IsNull } from 'typeorm';
import { DI } from '@/di-symbols.js';
import { EmailService } from '@/core/EmailService.js';
import { IdService } from '@/core/IdService.js';
import { SignupService } from '@/core/SignupService.js';
import { RoleService } from '@/core/RoleService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { bindThis } from '@/decorators.js';
import { FastifyReplyError } from '@/misc/fastify-reply-error.js';
import { L_CHARS, secureRndstr } from '@/misc/secure-rndstr.js';
import type { Config } from '@/config.js';
import type { MiMeta, RolesRepository, UsedUsernamesRepository, UserPendingsRepository, UserProfilesRepository, UsersRepository } from '@/models/_.js';
import type { MiLocalUser } from '@/models/User.js';
import type { MiRegistrationTicket } from '@/models/RegistrationTicket.js';
import type { Packed } from '@/misc/json-schema.js';
import { SignupInvitationService, invitationCodeMailTimeoutMs } from './SignupInvitationService.js';
import { SignupNotificationService } from './SignupNotificationService.js';
import { SignupSlotService } from './SignupSlotService.js';
import type { SignupAccess, SignupFlowInput, SignupFlowResult, SignupPendingCompletionResult, SignupRoute } from './SignupFlowTypes.js';

@Injectable()
export class SignupUsecaseService {
	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		@Inject(DI.userPendingsRepository)
		private userPendingsRepository: UserPendingsRepository,

		@Inject(DI.usedUsernamesRepository)
		private usedUsernamesRepository: UsedUsernamesRepository,

		@Inject(DI.rolesRepository)
		private rolesRepository: RolesRepository,

		private userEntityService: UserEntityService,
		private idService: IdService,
		private signupService: SignupService,
		private emailService: EmailService,
		private signupInvitationService: SignupInvitationService,
		private signupNotificationService: SignupNotificationService,
		private signupSlotService: SignupSlotService,
		private roleService: RoleService,
		private loggerService: LoggerService,
	) {
	}

	/**
	 * 招待コードに紐付いたロールを登録完了時に自動付与する。
	 * ロール付与に失敗しても登録自体は巻き戻さず、警告ログのみ残す。
	 */
	private async assignSignupRoles(account: MiLocalUser, roleIds: string[], ticket: MiRegistrationTicket | null): Promise<void> {
		if (roleIds.length === 0) return;
		const logger = this.loggerService.getLogger('signup');

		let moderator: MiLocalUser | null = null;
		if (ticket?.createdById != null) {
			moderator = await this.usersRepository.findOneBy({ id: ticket.createdById }) as MiLocalUser | null;
		}

		for (const roleId of roleIds) {
			try {
				// 紐付け後に conditional へ変更されたロールは明示付与の対象外とする
				const role = await this.rolesRepository.findOneBy({ id: roleId });
				if (role == null || role.target !== 'manual') {
					logger.warn(`Skipped assigning role ${roleId} to user ${account.id} on signup: role is missing or not manual`);
					continue;
				}
				await this.roleService.assign(account.id, roleId, null, moderator ?? undefined);
			} catch (err) {
				logger.warn(`Failed to assign role ${roleId} to user ${account.id} on signup: ${err instanceof Error ? err.message : String(err)}`);
			}
		}
	}

	private resolveSignupRoleIds(access: SignupAccess, ticket: MiRegistrationTicket | null): string[] {
		if (ticket != null && ticket.roleIds.length > 0) return ticket.roleIds;
		if (access.type === 'static' && access.codeKind === 'fixedInviteCode') {
			return this.meta.fixedInviteCodeRoleIds;
		}
		return [];
	}

	@bindThis
	public async signup(input: SignupFlowInput): Promise<SignupFlowResult> {
		const invitationCode = input.invitationCode;
		const access = await this.signupInvitationService.resolveAccess(invitationCode);
		let ticket = access.type === 'ticket' ? access.ticket : null;
		const hasStaticSignupCode = access.type === 'static';

		if (this.requiresEmailVerification(ticket)) {
			if (input.emailAddress == null || typeof input.emailAddress !== 'string') {
				return { type: 'rejected', statusCode: 400 };
			}

			const res = await this.emailService.validateEmailForAccount(input.emailAddress);
			if (!res.available) {
				return { type: 'rejected', statusCode: 400 };
			}

			if (!input.emailAddress) {
				throw new FastifyReplyError(400, 'EMAIL_NOT_PROVIDED');
			}
		}

		if (this.meta.approvalRequiredForSignup) {
			if (input.reason == null || typeof input.reason !== 'string') {
				return { type: 'rejected', statusCode: 400 };
			}
		}

		if (!hasStaticSignupCode && invitationCode && typeof invitationCode === 'string') {
			ticket = await this.signupInvitationService.findByCode(invitationCode);
			if (ticket != null && (ticket.usedById != null || this.signupInvitationService.isExpired(ticket))) {
				return { type: 'rejected', statusCode: 400 };
			}
		}

		const gate = await this.gateRegistration(access, invitationCode, ticket);
		if (gate.type === 'rejected') return gate;
		ticket = gate.ticket;

		try {
			const roleIds = this.resolveSignupRoleIds(access, ticket);
			switch (this.resolveRoute(ticket)) {
				case 'emailVerificationPending':
					return await this.signupWithEmailVerification(input, ticket, roleIds);
				case 'approvalPending':
					return await this.signupWithApproval(input, ticket, roleIds);
				case 'immediate':
					return await this.signupImmediately(input, ticket, roleIds);
			}
		} catch (err) {
			// 後続処理が失敗した場合、予約した登録スロットを自分のトークンであることを
			// 確認できたときだけ解除する (他のリクエストの予約は消さない)
			if (gate.slotToken != null) await this.signupSlotService.releaseIfMine(gate.slotToken);
			throw err;
		}
	}

	@bindThis
	public async completePendingSignup(code: string): Promise<SignupPendingCompletionResult> {
		const pendingUser = await this.userPendingsRepository.findOneByOrFail({ code });

		if (this.idService.parse(pendingUser.id).date.getTime() + invitationCodeMailTimeoutMs < Date.now()) {
			throw new FastifyReplyError(400, 'EXPIRED');
		}

		const { account } = await this.signupService.signup({
			username: pendingUser.username,
			passwordHash: pendingUser.password,
			reason: pendingUser.reason,
		});

		this.userPendingsRepository.delete({
			id: pendingUser.id,
		});

		const profile = await this.userProfilesRepository.findOneByOrFail({ userId: account.id });

		await this.userProfilesRepository.update({ userId: profile.userId }, {
			email: pendingUser.email,
			emailVerified: true,
			emailVerifyCode: null,
		});

		const ticket = await this.signupInvitationService.findByPendingUserId(pendingUser.id);
		if (ticket) {
			await this.signupInvitationService.consumeRegistrationTicket(ticket, account, { clearPendingUser: true });
		}

		await this.assignSignupRoles(account as MiLocalUser, pendingUser.roleIds, ticket);

		if (this.requiresApprovalPending(ticket)) {
			await this.signupNotificationService.sendApprovalPendingNotifications({
				username: pendingUser.username,
				reason: pendingUser.reason,
				emailAddress: pendingUser.email,
				useHtmlLineBreak: false,
			});

			return { type: 'approvalPending' };
		}

		await this.usersRepository.update({ id: account.id }, { approved: true });
		return { type: 'approved', account: account as MiLocalUser };
	}

	private requiresEmailVerification(ticket: MiRegistrationTicket | null): boolean {
		return this.meta.emailRequiredForSignup && !(ticket != null && ticket.skipEmailAuth);
	}

	private requiresApprovalPending(ticket: MiRegistrationTicket | null): boolean {
		return this.meta.approvalRequiredForSignup && (ticket == null || ticket.skipApproval === false);
	}

	private resolveRoute(ticket: MiRegistrationTicket | null): SignupRoute {
		if (this.requiresEmailVerification(ticket)) return 'emailVerificationPending';
		if (this.requiresApprovalPending(ticket)) return 'approvalPending';
		return 'immediate';
	}

	private async gateRegistration(access: SignupAccess, invitationCode: string | undefined, currentTicket: MiRegistrationTicket | null): Promise<{ type: 'allowed'; slotToken: string | null; ticket: MiRegistrationTicket | null } | { type: 'rejected'; statusCode: number }> {
		let ticket = currentTicket;
		const hasStaticSignupCode = access.type === 'static';

		// テスト時はこの機構は障害となるため無効にする
		if (process.env.NODE_ENV !== 'test' && this.meta.disableRegistration) {
			// 固定招待コード・合言葉は登録停止をバイパスできる
			if (!hasStaticSignupCode) {
				if (invitationCode == null || typeof invitationCode !== 'string') {
					return { type: 'rejected', statusCode: 400 };
				}

				// ここでの検証はあくまで早期リジェクトのための事前チェックで、
				// 実際の使用可否は消費直前の claimRegistrationTicket() が担保する
				ticket = await this.signupInvitationService.findByCode(invitationCode);
				if (ticket == null || ticket.usedById != null || this.signupInvitationService.isExpired(ticket)) {
					return { type: 'rejected', statusCode: 400 };
				}

				// メアド認証が有効の場合
				if (this.meta.emailRequiredForSignup) {
					// メアド認証済みならエラー
					if (ticket.usedBy) {
						return { type: 'rejected', statusCode: 400 };
					}

					// 認証しておらず、メール送信から30分以内ならエラー
					if (ticket.usedAt && ticket.usedAt.getTime() + invitationCodeMailTimeoutMs > Date.now()) {
						return { type: 'rejected', statusCode: 400 };
					}
				} else if (ticket.usedAt) {
					return { type: 'rejected', statusCode: 400 };
				}
			}
			// 登録停止と登録インターバル制限の両方が有効の場合は、登録停止のほうを優先する
		} else if (this.meta.secondsPerSignup > 0) {
			let usingInvitationCode = hasStaticSignupCode;

			if (!usingInvitationCode && invitationCode && typeof invitationCode === 'string') {
				ticket = await this.signupInvitationService.findByCode(invitationCode);
				usingInvitationCode = ticket != null && this.signupInvitationService.canBypassSignupInterval(ticket);
			}

			if (!usingInvitationCode) {
				const slotToken = await this.signupSlotService.reserve(this.meta.secondsPerSignup);
				if (slotToken == null) {
					throw new FastifyReplyError(429, 'SIGNUP_RATE_LIMIT_EXCEEDED');
				}
				return { type: 'allowed', slotToken, ticket };
			}
		}

		return { type: 'allowed', slotToken: null, ticket };
	}

	private async signupWithEmailVerification(input: SignupFlowInput, ticket: MiRegistrationTicket | null, roleIds: string[]): Promise<SignupFlowResult> {
		const { username, password, reason } = input;
		const emailAddress = input.emailAddress;
		if (!emailAddress) {
			throw new FastifyReplyError(400, 'EMAIL_NOT_PROVIDED');
		}
		if (await this.usersRepository.exists({ where: { usernameLower: username.toLowerCase(), host: IsNull() } })) {
			throw new FastifyReplyError(400, 'DUPLICATED_USERNAME');
		}

		// Check deleted username duplication
		if (await this.usedUsernamesRepository.exists({ where: { username: username.toLowerCase() } })) {
			throw new FastifyReplyError(400, 'USED_USERNAME');
		}

		const isPreserved = this.meta.preservedUsernames.map(x => x.toLowerCase()).includes(username.toLowerCase());
		if (isPreserved) {
			throw new FastifyReplyError(400, 'DENIED_USERNAME');
		}

		const code = secureRndstr(16, { chars: L_CHARS });

		// Generate hash of password
		const salt = await bcrypt.genSalt(8);
		const hash = await bcrypt.hash(password, salt);

		if (ticket && !await this.signupInvitationService.claimRegistrationTicket(ticket)) {
			return { type: 'rejected', statusCode: 400 };
		}

		try {
			const pendingUser = await this.userPendingsRepository.insertOne({
				id: this.idService.gen(),
				code,
				email: emailAddress,
				username,
				password: hash,
				reason: typeof reason === 'string' ? reason : '',
				roleIds,
			});

			const link = `${this.config.url}/signup-complete/${code}`;

			this.emailService.sendEmail(emailAddress, 'Signup',
				`To complete signup, please click this link:<br><a href="${link}">${link}</a>`,
				`To complete signup, please click this link: ${link}`);

			if (ticket) {
				await this.signupInvitationService.linkPendingUser(ticket, pendingUser.id);
			}
		} catch (err) {
			// 確保したコードが無駄に消費されたままになるのを防ぐ
			if (ticket) await this.signupInvitationService.releaseRegistrationTicket(ticket);
			throw err;
		}

		return { type: 'emailVerificationPending' };
	}

	private async signupWithApproval(input: SignupFlowInput, ticket: MiRegistrationTicket | null, roleIds: string[]): Promise<SignupFlowResult> {
		const { username, password, reason } = input;
		const host: string | null = process.env.NODE_ENV === 'test' ? (input.host ?? null) : null;

		// 承認待ちフローでも招待コードを確保・消費する
		// （消費しないと1つのコードで承認待ちアカウントを無限に作れる）
		if (ticket && !await this.signupInvitationService.claimRegistrationTicket(ticket)) {
			return { type: 'rejected', statusCode: 400 };
		}

		// 承認待ちフロー
		const { account } = await this.signupService.signup({
			username, password, host, reason,
		}).catch(async err => {
			// 確保したコードが無駄に消費されたままになるのを防ぐ
			// (release を await してから元のエラーを送出する。他の release フローと同じ)
			if (ticket) await this.signupInvitationService.releaseRegistrationTicket(ticket);
			throw err;
		});

		// 招待コードを消費する（承認待ちでもコードの再利用をさせない）
		if (ticket) {
			await this.signupInvitationService.consumeRegistrationTicket(ticket, account, { refreshUsedAt: true });
		}

		await this.assignSignupRoles(account as MiLocalUser, roleIds, ticket);

		await this.signupNotificationService.sendApprovalPendingNotifications({
			username: account.username,
			reason,
			emailAddress: input.emailAddress,
		});

		return { type: 'approvalPending' };
	}

	private async signupImmediately(input: SignupFlowInput, ticket: MiRegistrationTicket | null, roleIds: string[]): Promise<SignupFlowResult> {
		const { username, password, reason } = input;
		const host: string | null = process.env.NODE_ENV === 'test' ? (input.host ?? null) : null;

		if (ticket && !await this.signupInvitationService.claimRegistrationTicket(ticket)) {
			return { type: 'rejected', statusCode: 400 };
		}

		try {
			// ticket があれば承認待ちをスキップ
			const { account, secret } = await this.signupService.signup({
				username,
				password,
				host,
				reason,
				approved: (ticket != null && ticket.skipApproval) || !this.meta.approvalRequiredForSignup,
			});

			if (ticket) {
				await this.signupInvitationService.consumeRegistrationTicket(ticket, account);
			}

			await this.assignSignupRoles(account as MiLocalUser, roleIds, ticket);

			const res = await this.userEntityService.pack(account, account, {
				schema: 'MeDetailed',
				includeSecrets: true,
			}) as Packed<'MeDetailed'> & { token: string };

			res.token = secret;
			return {
				type: 'immediate',
				body: res,
			};
		} catch (err) {
			// 確保したコードが無駄に消費されたままになるのを防ぐ
			// (アカウントと紐付け済みの場合は release 側の条件により戻らない)
			if (ticket) await this.signupInvitationService.releaseRegistrationTicket(ticket);
			throw new FastifyReplyError(400, typeof err === 'string' ? err : (err as Error).toString());
		}
	}
}
