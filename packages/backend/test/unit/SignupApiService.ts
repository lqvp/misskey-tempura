/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, test, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import * as Redis from 'ioredis';
import { IsNull } from 'typeorm';
import { GlobalModule } from '@/GlobalModule.js';
import { CoreModule } from '@/core/CoreModule.js';
import { DI } from '@/di-symbols.js';
import { EmailService } from '@/core/EmailService.js';
import { IdService } from '@/core/IdService.js';
import { SignupApiService } from '@/server/api/SignupApiService.js';
import { SigninService } from '@/server/api/SigninService.js';
import { RateLimiterService } from '@/server/api/RateLimiterService.js';
import { SignupInvitationService } from '@tempura/backend/features/security-signup/signup/SignupInvitationService.js';
import { SignupNotificationService } from '@tempura/backend/features/security-signup/signup/SignupNotificationService.js';
import { SignupSlotService } from '@tempura/backend/features/security-signup/signup/SignupSlotService.js';
import { SignupUsecaseService } from '@tempura/backend/features/security-signup/signup/SignupUsecaseService.js';
import { SignupRoleAssignmentService } from '@tempura/backend/features/security-signup/signup/SignupRoleAssignmentService.js';
import type { MiMeta, ModerationLogsRepository, RegistrationTicketsRepository, RoleAssignmentsRepository, RolesRepository, UserPendingsRepository, UserProfilesRepository, UsersRepository } from '@/models/_.js';
import type { MiRegistrationTicket } from '@/models/RegistrationTicket.js';
import type { MiUser } from '@/models/User.js';
import type { TestingModule } from '@nestjs/testing';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { IncomingHttpHeaders } from 'node:http';

const TEST_IP = '203.0.113.10';

class FakeLimiter {
	public async limit() {
		return;
	}
}

type SentEmail = { to: string; subject: string; html: string; text: string };

class FakeEmailService {
	public sent: SentEmail[] = [];

	public async sendEmail(to: string, subject: string, html: string, text: string) {
		this.sent.push({ to, subject, html, text });
	}

	public async validateEmailForAccount() {
		return { available: true, reason: null };
	}
}

class DummyFastifyReply {
	public statusCode: number | undefined;

	code(statusCode: number): void {
		this.statusCode = statusCode;
	}
}

class DummyFastifyRequest {
	public ip = TEST_IP;
	public headers: IncomingHttpHeaders = { accept: 'application/json' };

	constructor(public body: Record<string, unknown>) {
	}
}

describe('SignupApiService', () => {
	let app: TestingModule;
	let signupApiService: SignupApiService;
	let signupInvitationService: SignupInvitationService;
	let signupRoleAssignmentService: SignupRoleAssignmentService;
	let signupSlotService: SignupSlotService;
	let signinService: SigninService;
	let meta: MiMeta;
	let redis: Redis.Redis;
	let idService: IdService;
	let usersRepository: UsersRepository;
	let userProfilesRepository: UserProfilesRepository;
	let userPendingsRepository: UserPendingsRepository;
	let registrationTicketsRepository: RegistrationTicketsRepository;
	let rolesRepository: RolesRepository;
	let roleAssignmentsRepository: RoleAssignmentsRepository;
	let moderationLogsRepository: ModerationLogsRepository;
	let fakeEmail: FakeEmailService;
	let adminUser: MiUser;
	let usernameCounter = 0;
	let ticketCounter = 0;

	function nextUsername(prefix = 'signupuser'): string {
		usernameCounter += 1;
		return `${prefix}${usernameCounter}`;
	}

	async function callSignup(body: Record<string, unknown>) {
		const request = new DummyFastifyRequest(body) as unknown as FastifyRequest<{ Body: any }>;
		const reply = new DummyFastifyReply();
		let res: unknown;
		let error: unknown;
		try {
			res = await signupApiService.signup(request, reply as unknown as FastifyReply);
		} catch (err) {
			error = err;
		}
		const status = reply.statusCode ?? ((error as { statusCode?: number } | undefined)?.statusCode ?? (error == null ? 200 : 500));
		return { status, res, error };
	}

	async function callSignupPending(body: Record<string, unknown>) {
		const request = new DummyFastifyRequest(body) as unknown as FastifyRequest<{ Body: { code: string } }>;
		const reply = new DummyFastifyReply();
		let res: unknown;
		let error: unknown;
		try {
			res = await signupApiService.signupPending(request, reply as unknown as FastifyReply);
		} catch (err) {
			error = err;
		}
		const status = reply.statusCode ?? ((error as { statusCode?: number } | undefined)?.statusCode ?? (error == null ? 200 : 500));
		return { status, res, error };
	}

	async function createTicket(options: Partial<Pick<MiRegistrationTicket, 'code' | 'skipEmailAuth' | 'skipApproval' | 'expiresAt' | 'roleIds'>> = {}) {
		ticketCounter += 1;
		return await registrationTicketsRepository.insertOne({
			id: idService.gen(),
			code: options.code ?? `ticket-${ticketCounter}`,
			createdById: adminUser.id,
			expiresAt: options.expiresAt ?? null,
			skipEmailAuth: options.skipEmailAuth ?? false,
			skipApproval: options.skipApproval ?? false,
			description: null,
			roleIds: options.roleIds ?? [],
		});
	}

	async function createRole(name: string) {
		return await rolesRepository.insertOne({
			id: idService.gen(),
			updatedAt: new Date(),
			lastUsedAt: new Date(),
			name,
			description: '',
			target: 'manual',
			permissionGroup: 'Community',
		});
	}

	// RoleService.assign 内のモデレーションログ INSERT は fire-and-forget のため、
	// テスト終了 (app.close での DB 切断) より先に完了させないと unhandled error になる。
	// チケット由来のロール付与を検証したテストでは、INSERT 完了をここで待ち合わせる。
	async function waitForAssignRoleLog(userId: string) {
		await vi.waitFor(async () => {
			const log = await moderationLogsRepository.createQueryBuilder('log')
				.where('log.type = :type', { type: 'assignRole' })
				.andWhere("log.info->>'userId' = :userId", { userId })
				.getOne();
			expect(log).not.toBeNull();
		}, { timeout: 5000, interval: 50 });
	}

	async function findUser(username: string) {
		return await usersRepository.findOneBy({ usernameLower: username.toLowerCase(), host: IsNull() });
	}

	beforeAll(async () => {
		fakeEmail = new FakeEmailService();
		app = await Test.createTestingModule({
			imports: [GlobalModule, CoreModule],
			providers: [
				SignupApiService,
				SignupInvitationService,
				SignupNotificationService,
				SignupSlotService,
				SignupUsecaseService,
				SignupRoleAssignmentService,
				SigninService,
				{ provide: RateLimiterService, useClass: FakeLimiter },
			],
		})
			.overrideProvider(EmailService).useValue(fakeEmail)
			.compile();
		await app.init();
		app.enableShutdownHooks();

		signupApiService = app.get(SignupApiService);
		signupInvitationService = app.get(SignupInvitationService);
		signupRoleAssignmentService = app.get(SignupRoleAssignmentService);
		signupSlotService = app.get(SignupSlotService);
		signinService = app.get(SigninService);
		meta = app.get(DI.meta);
		redis = app.get(DI.redis);
		idService = app.get(IdService);
		usersRepository = app.get(DI.usersRepository);
		userProfilesRepository = app.get(DI.userProfilesRepository);
		userPendingsRepository = app.get(DI.userPendingsRepository);
		registrationTicketsRepository = app.get(DI.registrationTicketsRepository);
		rolesRepository = app.get(DI.rolesRepository);
		roleAssignmentsRepository = app.get(DI.roleAssignmentsRepository);
		moderationLogsRepository = app.get(DI.moderationLogsRepository);

		vi.spyOn(signinService as never as { afterSignin: () => Promise<void> }, 'afterSignin').mockResolvedValue(undefined);

		const adminId = idService.gen();
		await usersRepository.insert({
			id: adminId,
			username: 'signupadmin',
			usernameLower: 'signupadmin',
			host: null,
			token: '0123456789abcdef',
		});
		adminUser = await usersRepository.findOneByOrFail({ id: adminId });
		await userProfilesRepository.insert({
			userId: adminUser.id,
			password: 'admin-password',
			email: 'signup-admin@example.com',
			emailVerified: true,
		});
		const adminRole = await rolesRepository.insertOne({
			id: idService.gen(),
			updatedAt: new Date(),
			lastUsedAt: new Date(),
			name: 'signup-test-admin',
			description: '',
			permissionGroup: 'Admin',
		});
		await roleAssignmentsRepository.insert({
			id: idService.gen(),
			userId: adminUser.id,
			roleId: adminRole.id,
			expiresAt: null,
		});
		meta.rootUserId = adminUser.id;
	});

	afterAll(async () => {
		await app.close();
	});

	beforeEach(async () => {
		meta.emailRequiredForSignup = false;
		meta.approvalRequiredForSignup = false;
		meta.disableRegistration = false;
		meta.secondsPerSignup = 0;
		meta.fixedInviteCode = null;
		meta.fixedInviteCodeRoleIds = [];
		meta.signupPassphrase = null;
		meta.enableLoginRiskDetection = false;
		meta.preservedUsernames = [];
		meta.prohibitedWordsForNameOfUser = [];
		meta.defaultFollowedUsers = [];
		meta.forciblyFollowedUsers = [];
		fakeEmail.sent.length = 0;
		await redis.del('signup:lastSignupAt');
	});

	afterEach(async () => {
		await redis.del('signup:lastSignupAt');
		vi.clearAllMocks();
	});

	test('通常登録は即時にアカウントとトークンを返す', async () => {
		const username = nextUsername();

		const result = await callSignup({ username, password: 'test' });

		expect(result.error).toBeUndefined();
		expect(result.status).toBe(200);
		expect((result.res as { token?: string }).token).toMatch(/^[a-zA-Z0-9]{16}$/);
		expect((await findUser(username))?.approved).toBe(true);
	});

	test('承認制ではアカウントを未承認のまま作成し、利用者と管理者へ通知する', async () => {
		meta.approvalRequiredForSignup = true;
		const username = nextUsername();
		const emailAddress = `${username}@example.com`;
		const ticket = await createTicket();

		const result = await callSignup({
			username,
			password: 'test',
			reason: 'please approve',
			emailAddress,
			invitationCode: ticket.code,
		});

		expect(result.error).toBeUndefined();
		expect(result.status).toBe(204);
		const account = await findUser(username);
		expect(account?.approved).toBe(false);
		const consumedTicket = await registrationTicketsRepository.findOneByOrFail({ id: ticket.id });
		expect(consumedTicket.usedById).toBe(account?.id);
		expect(consumedTicket.usedAt).not.toBeNull();
		expect(fakeEmail.sent.filter(mail => mail.to === emailAddress && mail.subject === 'Approval pending')).toHaveLength(1);
		expect(fakeEmail.sent.filter(mail => mail.to === 'signup-admin@example.com' && mail.subject === 'New user awaiting approval')).toHaveLength(1);
	});

	test('メール認証待ちを作成し、signup-pending で本登録してメールを検証済みにする', async () => {
		meta.emailRequiredForSignup = true;
		const username = nextUsername();
		const emailAddress = `${username}@example.com`;

		const pendingResult = await callSignup({ username, password: 'test', emailAddress });

		expect(pendingResult.error).toBeUndefined();
		expect(pendingResult.status).toBe(204);
		expect(await findUser(username)).toBeNull();
		const pending = await userPendingsRepository.findOneByOrFail({ username });
		expect(fakeEmail.sent.filter(mail => mail.to === emailAddress && mail.subject === 'Signup')).toHaveLength(1);

		const completed = await callSignupPending({ code: pending.code });

		expect(completed.error).toBeUndefined();
		expect(completed.status).toBe(200);
		expect((completed.res as { finished?: boolean }).finished).toBe(true);
		const account = await findUser(username);
		expect(account?.approved).toBe(true);
		const profile = await userProfilesRepository.findOneByOrFail({ userId: account!.id });
		expect(profile.email).toBe(emailAddress);
		expect(profile.emailVerified).toBe(true);
		expect(await userPendingsRepository.findOneBy({ id: pending.id })).toBeNull();
	});

	test('メール認証後に承認待ちとなる登録では通知し、招待コードを本登録アカウントへ紐付ける', async () => {
		meta.emailRequiredForSignup = true;
		meta.approvalRequiredForSignup = true;
		const ticket = await createTicket();
		const username = nextUsername();
		const emailAddress = `${username}@example.com`;

		const pendingResult = await callSignup({
			username,
			password: 'test',
			reason: 'please approve',
			emailAddress,
			invitationCode: ticket.code,
		});
		expect(pendingResult.status).toBe(204);
		const pending = await userPendingsRepository.findOneByOrFail({ username });

		const completed = await callSignupPending({ code: pending.code });

		expect(completed.error).toBeUndefined();
		expect((completed.res as { pendingApproval?: boolean }).pendingApproval).toBe(true);
		const account = await findUser(username);
		expect(account?.approved).toBe(false);
		const consumedTicket = await registrationTicketsRepository.findOneByOrFail({ id: ticket.id });
		expect(consumedTicket.usedById).toBe(account?.id);
		expect(consumedTicket.pendingUserId).toBeNull();
		const userApprovalMail = fakeEmail.sent.find(mail => mail.to === emailAddress && mail.subject === 'Approval pending');
		expect(userApprovalMail?.html).toBe('Your account is now pending approval. You will get notified when you have been accepted.');
		expect(fakeEmail.sent.filter(mail => mail.to === 'signup-admin@example.com' && mail.subject === 'New user awaiting approval')).toHaveLength(1);
	});

	test('通常の招待コードは即時登録で消費され、再利用できない', async () => {
		const ticket = await createTicket();
		const username = nextUsername();

		const first = await callSignup({ username, password: 'test', invitationCode: ticket.code });

		expect(first.error).toBeUndefined();
		expect(first.status).toBe(200);
		const account = await findUser(username);
		const consumed = await registrationTicketsRepository.findOneByOrFail({ id: ticket.id });
		expect(consumed.usedById).toBe(account?.id);
		expect(consumed.usedAt).not.toBeNull();

		const second = await callSignup({ username: nextUsername(), password: 'test', invitationCode: ticket.code });

		expect(second.status).toBe(400);
	});

	test('メール認証待ちの招待コードは pendingUser に紐付き、期限切れ pending なら再利用できる', async () => {
		meta.emailRequiredForSignup = true;
		const ticket = await createTicket();
		const firstUsername = nextUsername();
		const secondUsername = nextUsername();

		const first = await callSignup({
			username: firstUsername,
			password: 'test',
			emailAddress: `${firstUsername}@example.com`,
			invitationCode: ticket.code,
		});
		expect(first.status).toBe(204);

		const firstPending = await userPendingsRepository.findOneByOrFail({ username: firstUsername });
		let reloadedTicket = await registrationTicketsRepository.findOneByOrFail({ id: ticket.id });
		expect(reloadedTicket.pendingUserId).toBe(firstPending.id);
		expect(reloadedTicket.usedById).toBeNull();
		expect(reloadedTicket.usedAt).not.toBeNull();

		// メール再送期限を過ぎていても pendingUser が残っている間は再利用できない
		await registrationTicketsRepository.update({ id: ticket.id }, {
			usedAt: new Date(Date.now() - (31 * 60 * 1000)),
		});
		const blocked = await callSignup({
			username: secondUsername,
			password: 'test',
			emailAddress: `${secondUsername}@example.com`,
			invitationCode: ticket.code,
		});
		expect(blocked.status).toBe(400);

		// claim 側は pendingUser が存在しない場合を期限切れとみなして紐付けを外す
		await userPendingsRepository.delete({ id: firstPending.id });
		const reused = await callSignup({
			username: secondUsername,
			password: 'test',
			emailAddress: `${secondUsername}@example.com`,
			invitationCode: ticket.code,
		});

		expect(reused.error).toBeUndefined();
		expect(reused.status).toBe(204);
		const secondPending = await userPendingsRepository.findOneByOrFail({ username: secondUsername });
		reloadedTicket = await registrationTicketsRepository.findOneByOrFail({ id: ticket.id });
		expect(reloadedTicket.pendingUserId).toBe(secondPending.id);
		expect(reloadedTicket.usedById).toBeNull();
	});

	test('skipEmailAuth と skipApproval を持つ招待コードはメール認証と承認待ちを通さず即時登録する', async () => {
		meta.emailRequiredForSignup = true;
		meta.approvalRequiredForSignup = true;
		const ticket = await createTicket({ skipEmailAuth: true, skipApproval: true });
		const username = nextUsername();

		const result = await callSignup({
			username,
			password: 'test',
			reason: 'skip ticket',
			invitationCode: ticket.code,
		});

		expect(result.error).toBeUndefined();
		expect(result.status).toBe(200);
		expect((result.res as { token?: string }).token).toBeDefined();
		expect((await findUser(username))?.approved).toBe(true);
		expect(await userPendingsRepository.findOneBy({ username })).toBeNull();
	});

	test('固定招待コードと合言葉は登録インターバルのスロット確保を bypass する', async () => {
		meta.secondsPerSignup = 3600;
		meta.fixedInviteCode = 'fixed-secret';
		meta.signupPassphrase = 'Himitsu  Kotoba';
		await redis.set('signup:lastSignupAt', 'occupied', 'PX', 60_000, 'NX');

		const blocked = await callSignup({ username: nextUsername(), password: 'test' });
		expect(blocked.status).toBe(429);

		const fixed = await callSignup({ username: nextUsername(), password: 'test', invitationCode: 'fixed-secret' });
		expect(fixed.error).toBeUndefined();
		expect(fixed.status).toBe(200);

		const passphrase = await callSignup({ username: nextUsername(), password: 'test', invitationCode: 'himitsu kotoba' });
		expect(passphrase.error).toBeUndefined();
		expect(passphrase.status).toBe(200);
	});

	test('登録失敗時は自分の signup スロット予約だけを解除する', async () => {
		meta.secondsPerSignup = 3600;

		const failed = await callSignup({ username: 'invalid.', password: 'test' });

		expect(failed.status).toBe(400);
		expect(await redis.get('signup:lastSignupAt')).toBeNull();
	});

	test('招待コード claim は同時実行で1件だけ成功する', async () => {
		const ticket = await createTicket();

		const results = await Promise.all([
			signupInvitationService.claimRegistrationTicket(ticket),
			signupInvitationService.claimRegistrationTicket(ticket),
		]);

		expect(results.sort()).toEqual([false, true]);
		expect((await registrationTicketsRepository.findOneByOrFail({ id: ticket.id })).usedAt).not.toBeNull();
	});

	test('signup スロットは同時予約を1件だけ成功させ、所有者以外の解除を拒否する', async () => {
		const [first, second] = await Promise.all([
			signupSlotService.reserve(3600),
			signupSlotService.reserve(3600),
		]);
		const token = [first, second].find(value => value != null);

		expect(token).toBeDefined();
		expect([first, second].filter(value => value == null)).toHaveLength(1);
		expect(await redis.get('signup:lastSignupAt')).toBe(token);

		await signupSlotService.releaseIfMine('not-the-owner');
		expect(await redis.get('signup:lastSignupAt')).toBe(token);

		await signupSlotService.releaseIfMine(token!);
		expect(await redis.get('signup:lastSignupAt')).toBeNull();
	});

	test('ロール紐付き招待コードで即時登録するとロールが付与される', async () => {
		const role = await createRole('invite-role-immediate');
		const ticket = await createTicket({ roleIds: [role.id] });
		const username = nextUsername();

		const result = await callSignup({ username, password: 'test', invitationCode: ticket.code });

		expect(result.error).toBeUndefined();
		expect(result.status).toBe(200);
		const account = await findUser(username);
		const assignment = await roleAssignmentsRepository.findOneBy({ userId: account!.id, roleId: role.id });
		expect(assignment).not.toBeNull();
		await waitForAssignRoleLog(account!.id);
	});

	test('ロール紐付き固定招待コードで登録するとロールが付与される', async () => {
		const role = await createRole('invite-role-fixed');
		meta.fixedInviteCode = 'fixed-secret-role';
		meta.fixedInviteCodeRoleIds = [role.id];
		const username = nextUsername();

		const result = await callSignup({ username, password: 'test', invitationCode: 'fixed-secret-role' });

		expect(result.error).toBeUndefined();
		expect(result.status).toBe(200);
		const account = await findUser(username);
		expect(await roleAssignmentsRepository.findOneBy({ userId: account!.id, roleId: role.id })).not.toBeNull();
	});

	test('合言葉での登録ではロールが付与されない', async () => {
		const role = await createRole('invite-role-passphrase');
		meta.signupPassphrase = 'Himitsu Kotoba';
		meta.fixedInviteCodeRoleIds = [role.id];
		const username = nextUsername();

		const result = await callSignup({ username, password: 'test', invitationCode: 'himitsu kotoba' });

		expect(result.error).toBeUndefined();
		expect(result.status).toBe(200);
		const account = await findUser(username);
		expect(await roleAssignmentsRepository.findOneBy({ userId: account!.id, roleId: role.id })).toBeNull();
	});

	test('メール認証待ち経由でもロールが本登録時に付与される', async () => {
		meta.emailRequiredForSignup = true;
		const role = await createRole('invite-role-pending');
		const ticket = await createTicket({ roleIds: [role.id] });
		const username = nextUsername();
		const emailAddress = `${username}@example.com`;

		const pendingResult = await callSignup({ username, password: 'test', emailAddress, invitationCode: ticket.code });
		expect(pendingResult.status).toBe(204);
		expect(await findUser(username)).toBeNull();
		const pending = await userPendingsRepository.findOneByOrFail({ username });
		expect(pending.roleIds).toEqual([role.id]);

		const completed = await callSignupPending({ code: pending.code });

		expect(completed.error).toBeUndefined();
		const account = await findUser(username);
		expect(await roleAssignmentsRepository.findOneBy({ userId: account!.id, roleId: role.id })).not.toBeNull();
		await waitForAssignRoleLog(account!.id);
	});

	test('承認待ち経由ではロールは承認完了時に付与される', async () => {
		meta.approvalRequiredForSignup = true;
		const role = await createRole('invite-role-approval');
		const ticket = await createTicket({ roleIds: [role.id] });
		const username = nextUsername();

		const result = await callSignup({
			username,
			password: 'test',
			reason: 'please approve',
			emailAddress: `${username}@example.com`,
			invitationCode: ticket.code,
		});

		expect(result.error).toBeUndefined();
		const account = await findUser(username);
		expect(account?.approved).toBe(false);
		// 承認前は付与されず、profile に保留される
		expect(await roleAssignmentsRepository.findOneBy({ userId: account!.id, roleId: role.id })).toBeNull();
		const profileBefore = await userProfilesRepository.findOneByOrFail({ userId: account!.id });
		expect(profileBefore.pendingApprovalRoleIds).toEqual([role.id]);

		// 承認完了で付与され、保留はクリアされる
		await signupRoleAssignmentService.assignPendingApprovalRoles(account!.id);

		expect(await roleAssignmentsRepository.findOneBy({ userId: account!.id, roleId: role.id })).not.toBeNull();
		const profileAfter = await userProfilesRepository.findOneByOrFail({ userId: account!.id });
		expect(profileAfter.pendingApprovalRoleIds).toEqual([]);
		await waitForAssignRoleLog(account!.id);
	});
});
