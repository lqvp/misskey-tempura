/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { IsNull } from 'typeorm';
import { DI } from '@/di-symbols.js';
import { EmailService } from '@/core/email/EmailService.js';
import { IdService } from '@/core/IdService.js';
import { SignupService } from '@/core/SignupService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { bindThis } from '@/decorators.js';
import { FastifyReplyError } from '@/misc/fastify-reply-error.js';
import { L_CHARS, secureRndstr } from '@/misc/secure-rndstr.js';
import type { Config } from '@/config.js';
import type { MiMeta, UsedUsernamesRepository, UserPendingsRepository, UserProfilesRepository, UsersRepository } from '@/models/_.js';
import type { MiLocalUser } from '@/models/User.js';
import type { MiRegistrationTicket } from '@/models/RegistrationTicket.js';
import type { Packed } from '@/misc/json-schema.js';
import { SignupInvitationService, invitationCodeMailTimeoutMs } from './SignupInvitationService.js';
import { SignupNotificationService, type SignupApprovalNetworkRestriction } from './SignupNotificationService.js';
import { SignupSlotService } from './SignupSlotService.js';
import { SignupRoleAssignmentService } from '@/core/SignupRoleAssignmentService.js';
import { RoleService } from '@/core/RoleService.js';
import { SignupIpRestrictionService, type SignupIpRestrictionOutcome } from '@/core/SignupIpRestrictionService.js';
import type { SignupIpInviteBypassTarget } from '@/misc/signup-ip-policy.js';
import type { EmailValidationRiskReason } from '@/misc/email-validation-policy.js';
import type { SignupAccess, SignupFlowInput, SignupFlowResult, SignupPendingCompletionResult, SignupPendingContext, SignupRoute } from './SignupFlowTypes.js';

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

		private userEntityService: UserEntityService,
		private idService: IdService,
		private signupService: SignupService,
		private emailService: EmailService,
		private signupInvitationService: SignupInvitationService,
		private signupNotificationService: SignupNotificationService,
		private signupSlotService: SignupSlotService,
		private signupRoleAssignmentService: SignupRoleAssignmentService,
		private roleService: RoleService,
		private signupIpRestrictionService: SignupIpRestrictionService,
	) {
	}

	private resolveInviteBypassTarget(access: SignupAccess, ticket: MiRegistrationTicket | null): SignupIpInviteBypassTarget | null {
		if (access.type === 'static') {
			return access.codeKind;
		}
		if (ticket != null && ticket.usedById == null && !this.signupInvitationService.isExpired(ticket)) {
			return 'ticket';
		}
		return null;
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

		if (!hasStaticSignupCode && invitationCode && typeof invitationCode === 'string') {
			ticket = await this.signupInvitationService.findByCode(invitationCode);
			if (ticket != null && (ticket.usedById != null || this.signupInvitationService.isExpired(ticket))) {
				return { type: 'rejected', statusCode: 400 };
			}
		}

		// IP 制限は招待コードのバイパス判定に影響するので、その有効性確認の直後に評価する
		const inviteKind = this.resolveInviteBypassTarget(access, ticket);
		const ipEval = input.ip != null
			? await this.signupIpRestrictionService.evaluateAndRecord({
				ip: input.ip,
				inviteKind,
			})
			: null;

		if (ipEval?.decision === 'block') {
			throw new FastifyReplyError(403, 'SIGNUP_RESTRICTED_BY_NETWORK');
		}

		let forceApproval = ipEval?.decision === 'requireApproval';
		const signupIpLogId = ipEval?.logId ?? null;
		let signupEmailValidationReasons: EmailValidationRiskReason[] = [];

		const gate = await this.gateRegistration(access, invitationCode, ticket);
		if (gate.type === 'rejected') return gate;
		ticket = gate.ticket;

		try {
			const releaseIfRejected = async <T extends SignupFlowResult>(result: T): Promise<T> => {
				if (result.type === 'rejected' && gate.slotToken != null) {
					await this.signupSlotService.releaseIfMine(gate.slotToken);
				}
				return result;
			};

			const roleIds = this.resolveSignupRoleIds(access, ticket);
			const skipFlags = await this.resolveEffectiveSkipFlags(ticket);
			const requiresEmailVerification = this.requiresEmailVerification(skipFlags);

			if (requiresEmailVerification) {
				if (input.emailAddress == null || typeof input.emailAddress !== 'string' || input.emailAddress.trim() === '') {
					return await releaseIfRejected({ type: 'rejected', statusCode: 400 });
				}
			} else if (typeof input.emailAddress === 'string' && input.emailAddress.trim() === '') {
				// 任意入力では空白だけの値を未入力として扱い、通知先や検証対象へ残さない
				input = { ...input, emailAddress: undefined };
			}

			if (this.meta.approvalRequiredForSignup) {
				if (input.reason == null || typeof input.reason !== 'string') {
					return await releaseIfRejected({ type: 'rejected', statusCode: 400 });
				}
			}

			// メール認証スキップ付きの招待でも、アドレスが入力されている限り捨てアド・MX 検証は適用する。
			// 登録ゲートを通った要求だけに絞り、未認証リクエストによる DNS / 外部 API への増幅を防ぐ
			if (typeof input.emailAddress === 'string' && input.emailAddress.trim() !== '') {
				const res = await this.emailService.validateEmailDetailed(input.emailAddress);
				if (!res.available) {
					return await releaseIfRejected({ type: 'rejected', statusCode: 400 });
				}
				if (res.decision === 'requireApproval') {
					forceApproval = true;
					signupEmailValidationReasons = res.riskReasons;
				}
			}

			// 検証待ちの間に招待者の停止・権限剥奪があっても、古いスキップ権限で登録しない
			const latestSkipFlags = await this.resolveEffectiveSkipFlags(ticket);
			if (this.requiresEmailVerification(latestSkipFlags) && (input.emailAddress == null || typeof input.emailAddress !== 'string' || input.emailAddress.trim() === '')) {
				return await releaseIfRejected({ type: 'rejected', statusCode: 400 });
			}

			switch (this.resolveRoute(latestSkipFlags, forceApproval)) {
				case 'emailVerificationPending':
					return await releaseIfRejected(await this.signupWithEmailVerification(input, ticket, roleIds, forceApproval, signupIpLogId, inviteKind, signupEmailValidationReasons));
				case 'approvalPending':
					return await releaseIfRejected(await this.signupWithApproval(input, ticket, roleIds, signupIpLogId, forceApproval, false, ipEval?.decision === 'requireApproval' ? ipEval : undefined, signupEmailValidationReasons));
				case 'immediate':
					return await releaseIfRejected(await this.signupImmediately(input, ticket, roleIds, signupIpLogId));
			}
		} catch (err) {
			// 後続処理が失敗した場合、予約した登録スロットを自分のトークンであることを
			// 確認できたときだけ解除する (他のリクエストの予約は消さない)
			if (gate.slotToken != null) await this.signupSlotService.releaseIfMine(gate.slotToken);
			throw err;
		}
	}

	@bindThis
	public async completePendingSignup(code: string, ctx?: SignupPendingContext): Promise<SignupPendingCompletionResult> {
		const pendingUser = await this.userPendingsRepository.findOneByOrFail({ code });

		if (this.idService.parse(pendingUser.id).date.getTime() + invitationCodeMailTimeoutMs < Date.now()) {
			throw new FastifyReplyError(400, 'EXPIRED');
		}

		const ticketForDeferral = await this.signupInvitationService.findByPendingUserId(pendingUser.id);
		const storedInviteKind: SignupIpInviteBypassTarget | null = pendingUser.signupInviteKind
			?? (ticketForDeferral != null ? 'ticket' : null);
		// ticket がメール確認前に削除された場合は、登録自体は継続させても IP 制限の ticket bypass だけは残さない
		const pendingInviteKind = storedInviteKind === 'ticket' && ticketForDeferral == null ? null : storedInviteKind;
		const pendingIpEval = ctx?.ip != null
			? await this.signupIpRestrictionService.evaluateAndRecord({
				ip: ctx.ip,
				inviteKind: pendingInviteKind,
			})
			: null;

		if (pendingIpEval?.decision === 'block') {
			throw new FastifyReplyError(403, 'SIGNUP_RESTRICTED_BY_NETWORK');
		}

		const forceApproval = pendingUser.forceApproval || pendingIpEval?.decision === 'requireApproval';
		const effectiveSkipFlags = await this.resolveEffectiveSkipFlags(ticketForDeferral);
		const requiresApproval = this.requiresApprovalPending(effectiveSkipFlags, forceApproval);

		// 承認状態は作成前の判定どおりに作り、完了時点の招待者状態だけを再評価する。
		// 保留ロールは後から承認待ちへ切り替わる場合に備えて、アカウント作成と同じトランザクションで保持する
		const deferRoleAssignment = pendingUser.roleIds.length > 0;

		const { account, isTheFirstUser } = await this.signupService.signup({
			username: pendingUser.username,
			passwordHash: pendingUser.password,
			reason: pendingUser.reason,
			approved: requiresApproval ? false : undefined,
			forcedSignupApproval: forceApproval,
			pendingApprovalRoleIds: deferRoleAssignment ? pendingUser.roleIds : undefined,
		});

		const profile = await this.userProfilesRepository.findOneByOrFail({ userId: account.id });

		await this.userProfilesRepository.update({ userId: profile.userId }, {
			email: pendingUser.email,
			emailVerified: true,
			emailVerifyCode: null,
		});

		let ticket = ticketForDeferral;
		if (ticket) {
			const consumed = await this.signupInvitationService.consumeRegistrationTicket(ticket, account, { clearPendingUser: true });
			if (!consumed) ticket = null;
		}

		await this.userPendingsRepository.delete({
			id: pendingUser.id,
		});

		await this.signupIpRestrictionService.attachUserToLog(pendingUser.signupIpLogId, account.id);
		if (pendingIpEval?.logId != null && pendingIpEval.logId !== pendingUser.signupIpLogId) {
			await this.signupIpRestrictionService.attachUserToLog(pendingIpEval.logId, account.id);
		}

		// アカウント作成中に招待者が凍結・権限剥奪された場合でも、承認確定前の状態で再評価する
		const finalSkipFlags = await this.resolveEffectiveSkipFlags(ticket);
		// 一度承認待ちと判断した登録は、作成中の再評価で承認不要側へ戻さない。
		// ただし最初のユーザーだけは承認者が存在しないため、承認待ちにはしない
		const finalRequiresApproval = !isTheFirstUser && (requiresApproval || this.requiresApprovalPending(finalSkipFlags, forceApproval));

		if (finalRequiresApproval) {
			// 作成時は承認不要でも、完了時点の再評価で必要になった場合は未承認へ切り替える。
			// 作成時点で未承認なら、完了処理中の管理者承認を取り消さない
			if (account.approved) {
				// 作成後に承認待ちへ切り替えた場合は、全体設定が無効でも decline できるよう個別承認必須フラグも残す
				await this.usersRepository.update({ id: account.id }, { approved: false, forcedSignupApproval: true });
			}
			let networkRestriction: SignupApprovalNetworkRestriction | undefined;
			if (pendingIpEval?.decision === 'requireApproval') {
				networkRestriction = pendingIpEval;
			} else {
				const initialNetworkLog = await this.signupIpRestrictionService.getLogSummary(pendingUser.signupIpLogId);
				if (initialNetworkLog?.decision === 'requireApproval') {
					networkRestriction = { ...initialNetworkLog, asnOrg: null };
				}
			}

			await this.signupNotificationService.sendApprovalPendingNotifications({
				username: pendingUser.username,
				reason: pendingUser.reason,
				emailAddress: pendingUser.email,
				useHtmlLineBreak: false,
				networkRestriction,
				emailValidationReasons: pendingUser.signupEmailValidationReasons,
			});

			return { type: 'approvalPending' };
		}

		await this.signupRoleAssignmentService.assignSignupRoles(account as MiLocalUser, pendingUser.roleIds, ticket);
		if (deferRoleAssignment) {
			await this.userProfilesRepository.update({ userId: profile.userId }, { pendingApprovalRoleIds: [] });
		}

		await this.usersRepository.update({ id: account.id }, { approved: true });
		return { type: 'approved', account: account as MiLocalUser };
	}

	// スキップフラグは発行時ではなく利用時に発行者の権限を再評価する。
	// 権限剥奪や凍結の後も溜め置きしたコードで承認・メール認証を迂回されるのを防ぐ。
	private async resolveEffectiveSkipFlags(ticket: MiRegistrationTicket | null): Promise<{ skipEmailAuth: boolean; skipApproval: boolean }> {
		if (ticket == null || (!ticket.skipEmailAuth && !ticket.skipApproval)) {
			return { skipEmailAuth: false, skipApproval: false };
		}
		if (ticket.createdById == null) {
			return { skipEmailAuth: false, skipApproval: false };
		}
		const inviter = await this.usersRepository.findOneBy({ id: ticket.createdById });
		if (inviter == null || inviter.isSuspended) {
			return { skipEmailAuth: false, skipApproval: false };
		}
		// 管理者の発行したコードはロールポリシーを持たなくても有効にする。
		// admin/invite/create はポリシー確認なしでスキップ付きコードを発行できるため
		if (await this.roleService.isAdministrator(inviter)) {
			return { skipEmailAuth: ticket.skipEmailAuth, skipApproval: ticket.skipApproval };
		}
		const policies = await this.roleService.getUserPolicies(inviter.id);
		return {
			skipEmailAuth: ticket.skipEmailAuth && policies.canSkipInviteEmailAuth,
			skipApproval: ticket.skipApproval && policies.canSkipInviteApproval,
		};
	}

	private requiresEmailVerification(skipFlags: { skipEmailAuth: boolean }): boolean {
		return this.meta.emailRequiredForSignup && !skipFlags.skipEmailAuth;
	}

	private requiresApprovalPending(skipFlags: { skipApproval: boolean }, forceApproval = false): boolean {
		return forceApproval || (this.meta.approvalRequiredForSignup && !skipFlags.skipApproval);
	}

	private resolveRoute(skipFlags: { skipEmailAuth: boolean; skipApproval: boolean }, forceApproval = false): SignupRoute {
		if (this.requiresEmailVerification(skipFlags)) return 'emailVerificationPending';
		if (this.requiresApprovalPending(skipFlags, forceApproval)) return 'approvalPending';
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

	private async signupWithEmailVerification(input: SignupFlowInput, ticket: MiRegistrationTicket | null, roleIds: string[], forceApproval = false, signupIpLogId: string | null = null, signupInviteKind: SignupIpInviteBypassTarget | null = null, signupEmailValidationReasons: EmailValidationRiskReason[] = []): Promise<SignupFlowResult> {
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
				forceApproval,
				signupIpLogId,
				signupInviteKind,
				signupEmailValidationReasons,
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

	private async signupWithApproval(input: SignupFlowInput, ticket: MiRegistrationTicket | null, roleIds: string[], signupIpLogId: string | null = null, forcedSignupApproval = false, ticketAlreadyClaimed = false, networkRestriction?: SignupIpRestrictionOutcome, emailValidationReasons: EmailValidationRiskReason[] = []): Promise<SignupFlowResult> {
		const { username, password, reason } = input;
		const host: string | null = process.env.NODE_ENV === 'test' ? (input.host ?? null) : null;

		// 承認待ちフローでも招待コードを確保・消費する
		// （消費しないと1つのコードで承認待ちアカウントを無限に作れる）
		if (ticket && !ticketAlreadyClaimed && !await this.signupInvitationService.claimRegistrationTicket(ticket)) {
			return { type: 'rejected', statusCode: 400 };
		}

		// 承認待ちフロー
		// 承認制では承認完了までロールを付与しない。
		// アカウント作成と同じトランザクションで profile に保持し、承認漏れの競合を防ぐ
		const { account, secret } = await this.signupService.signup({
			username, password, host, reason,
			approved: false,
			forcedSignupApproval,
			pendingApprovalRoleIds: roleIds.length > 0 ? roleIds : undefined,
			email: input.emailAddress ?? null,
			emailVerified: false,
		}).catch(async err => {
			// 確保したコードが無駄に消費されたままになるのを防ぐ
			// (release を await してから元のエラーを送出する。他の release フローと同じ)
			if (ticket) await this.signupInvitationService.releaseRegistrationTicket(ticket);
			throw err;
		});

		await this.signupIpRestrictionService.attachUserToLog(signupIpLogId, account.id);

		// 招待コードを消費する（承認待ちでもコードの再利用をさせない）
		if (ticket) {
			await this.signupInvitationService.consumeRegistrationTicket(ticket, account, { refreshUsedAt: true });
		}

		// 最初のユーザーは SignupService 側で常に承認済みになるため、承認待ち画面へ送らない
		if (account.approved) {
			await this.signupRoleAssignmentService.assignSignupRoles(account as MiLocalUser, roleIds, ticket);
			if (roleIds.length > 0) {
				await this.userProfilesRepository.update({ userId: account.id }, { pendingApprovalRoleIds: [] });
			}

			const res = await this.userEntityService.pack(account, account, {
				schema: 'MeDetailed',
				includeSecrets: true,
			}) as Packed<'MeDetailed'> & { token: string };
			res.token = secret;
			return {
				type: 'immediate',
				body: res,
			};
		}

		await this.signupNotificationService.sendApprovalPendingNotifications({
			username: account.username,
			reason,
			emailAddress: input.emailAddress,
			networkRestriction,
			emailValidationReasons,
		});

		return { type: 'approvalPending' };
	}

	private async signupImmediately(input: SignupFlowInput, ticket: MiRegistrationTicket | null, roleIds: string[], signupIpLogId: string | null = null): Promise<SignupFlowResult> {
		const { username, password, reason } = input;
		const host: string | null = process.env.NODE_ENV === 'test' ? (input.host ?? null) : null;

		if (ticket && !await this.signupInvitationService.claimRegistrationTicket(ticket)) {
			return { type: 'rejected', statusCode: 400 };
		}

		// コード確保後に招待者が凍結・権限剥奪されていないかを、承認スキップ確定前に再評価する
		let finalSkipFlags: { skipEmailAuth: boolean; skipApproval: boolean };
		try {
			finalSkipFlags = await this.resolveEffectiveSkipFlags(ticket);
		} catch (err) {
			// 照会失敗時はアカウントを作らずに確保したコードを解放する
			if (ticket) await this.signupInvitationService.releaseRegistrationTicket(ticket);
			throw err;
		}
		if (this.requiresApprovalPending(finalSkipFlags)) {
			return await this.signupWithApproval(input, ticket, roleIds, signupIpLogId, false, true);
		}

		try {
			// ticket があれば承認待ちをスキップ
			const { account, secret } = await this.signupService.signup({
				username,
				password,
				host,
				reason,
				approved: finalSkipFlags.skipApproval || !this.meta.approvalRequiredForSignup,
			});

			await this.signupIpRestrictionService.attachUserToLog(signupIpLogId, account.id);

			if (ticket) {
				await this.signupInvitationService.consumeRegistrationTicket(ticket, account);
			}

			await this.signupRoleAssignmentService.assignSignupRoles(account as MiLocalUser, roleIds, ticket);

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
