/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import { describe, expect, test, vi } from 'vitest';
import { SignupUsecaseService } from '@/server/api/signup/SignupUsecaseService.js';
import { FastifyReplyError } from '@/misc/fastify-reply-error.js';

function createUsecase(overrides?: {
	meta?: Record<string, unknown>;
	evaluateAndRecord?: ReturnType<typeof vi.fn>;
	resolveAccess?: ReturnType<typeof vi.fn>;
	pendingUser?: Record<string, unknown>;
	pendingTicket?: Record<string, unknown> | null;
	usersFindOneBy?: ReturnType<typeof vi.fn>;
	validateEmailDetailed?: ReturnType<typeof vi.fn>;
	canSkipInviteApproval?: boolean;
	canSkipInviteEmailAuth?: boolean;
}) {
	const meta = {
		disableRegistration: false,
		emailRequiredForSignup: false,
		approvalRequiredForSignup: false,
		secondsPerSignup: 0,
		preservedUsernames: [],
		fixedInviteCodeRoleIds: [],
		...overrides?.meta,
	};

	const usersRepository = {
		exists: vi.fn().mockResolvedValue(false),
		findOneBy: overrides?.usersFindOneBy ?? vi.fn().mockResolvedValue(null),
		update: vi.fn().mockResolvedValue(undefined),
	};
	const userProfilesRepository = {
		findOneByOrFail: vi.fn().mockResolvedValue({ userId: 'u1' }),
		update: vi.fn().mockResolvedValue(undefined),
	};
	const userPendingsRepository = {
		insertOne: vi.fn().mockResolvedValue({ id: 'p1' }),
		findOneByOrFail: vi.fn().mockResolvedValue(overrides?.pendingUser ?? {
			id: 'p1',
			code: 'code123',
			username: 'alice',
			email: 'alice@example.com',
			password: 'hash',
			reason: '',
			roleIds: [],
			forceApproval: true,
			signupIpLogId: 'log1',
			signupInviteKind: null,
			signupEmailValidationReasons: [],
		}),
		delete: vi.fn().mockResolvedValue(undefined),
	};
	const usedUsernamesRepository = {
		exists: vi.fn().mockResolvedValue(false),
	};
	const userEntityService = {
		pack: vi.fn().mockResolvedValue({ id: 'u1', username: 'alice' }),
	};
	const idService = {
		gen: vi.fn().mockReturnValue('p1'),
		parse: vi.fn().mockReturnValue({ date: new Date() }),
	};
	const signupService = {
		signup: vi.fn().mockResolvedValue({ account: { id: 'u1', username: 'alice' }, secret: 'tok' }),
	};
	const emailService = {
		validateEmailForAccount: vi.fn().mockResolvedValue({ available: true }),
		validateEmailDetailed: overrides?.validateEmailDetailed ?? vi.fn().mockResolvedValue({
			available: true,
			reason: null,
			decision: 'allow',
			riskReasons: [],
		}),
		sendEmail: vi.fn(),
	};
	const signupInvitationService = {
		resolveAccess: overrides?.resolveAccess ?? vi.fn().mockResolvedValue({ type: 'none' }),
		findByCode: vi.fn().mockResolvedValue(null),
		findByPendingUserId: vi.fn().mockResolvedValue(overrides?.pendingTicket ?? null),
		isExpired: vi.fn().mockReturnValue(false),
		claimRegistrationTicket: vi.fn().mockResolvedValue(true),
		releaseRegistrationTicket: vi.fn().mockResolvedValue(undefined),
		linkPendingUser: vi.fn().mockResolvedValue(undefined),
		consumeRegistrationTicket: vi.fn().mockResolvedValue(true),
		canBypassSignupInterval: vi.fn().mockReturnValue(false),
	};
	const signupNotificationService = {
		sendApprovalPendingNotifications: vi.fn().mockResolvedValue(undefined),
	};
	const signupSlotService = {
		reserve: vi.fn().mockResolvedValue('slot1'),
		releaseIfMine: vi.fn().mockResolvedValue(undefined),
	};
	const signupRoleAssignmentService = {
		assignSignupRoles: vi.fn().mockResolvedValue(undefined),
	};
	const roleService = {
		isAdministrator: vi.fn().mockResolvedValue(false),
		getUserPolicies: vi.fn().mockResolvedValue({ canSkipInviteEmailAuth: overrides?.canSkipInviteEmailAuth ?? false, canSkipInviteApproval: overrides?.canSkipInviteApproval ?? false }),
	};
	const signupIpRestrictionService = {
		evaluateAndRecord: overrides?.evaluateAndRecord ?? vi.fn().mockResolvedValue({
			decision: 'allow',
			reasons: [],
			normalizedIp: '203.0.113.10',
			country: 'JP',
			asn: 2497,
			asnOrg: 'IIJ',
			inviteBypassed: false,
			allowlisted: false,
			logId: null,
		}),
		attachUserToLog: vi.fn().mockResolvedValue(undefined),
		getLogSummary: vi.fn().mockResolvedValue(null),
	};

	const usecase = new SignupUsecaseService(
		{ url: 'https://example.com' } as any,
		meta as any,
		usersRepository as any,
		userProfilesRepository as any,
		userPendingsRepository as any,
		usedUsernamesRepository as any,
		userEntityService as any,
		idService as any,
		signupService as any,
		emailService as any,
		signupInvitationService as any,
		signupNotificationService as any,
		signupSlotService as any,
		signupRoleAssignmentService as any,
		roleService as any,
		signupIpRestrictionService as any,
	);

	return {
		usecase,
		signupService,
		signupInvitationService,
		signupSlotService,
		signupIpRestrictionService,
		signupNotificationService,
		userPendingsRepository,
		usersRepository,
		userProfilesRepository,
		emailService,
		roleService,
		signupRoleAssignmentService,
		userEntityService,
	};
}

describe('SignupUsecaseService IP restriction integration', () => {
	test('block rejects with 403 before claiming ticket, reserving slot, or creating user', async () => {
		const { usecase, signupService, signupInvitationService, signupSlotService, emailService } = createUsecase({
			meta: { secondsPerSignup: 60, emailRequiredForSignup: true },
			evaluateAndRecord: vi.fn().mockResolvedValue({
				decision: 'block',
				reasons: ['tor'],
				normalizedIp: '198.51.100.1',
				country: 'US',
				asn: 14061,
				asnOrg: null,
				inviteBypassed: false,
				allowlisted: false,
				logId: 'log-block',
			}),
		});

		await expect(usecase.signup({
			username: 'alice',
			password: 'password123',
			emailAddress: 'alice@example.com',
			ip: '198.51.100.1',
		})).rejects.toMatchObject({
			statusCode: 403,
			message: 'SIGNUP_RESTRICTED_BY_NETWORK',
		});

		expect(emailService.validateEmailForAccount).not.toHaveBeenCalled();
		expect(emailService.validateEmailDetailed).not.toHaveBeenCalled();
		expect(signupSlotService.reserve).not.toHaveBeenCalled();
		expect(signupInvitationService.claimRegistrationTicket).not.toHaveBeenCalled();
		expect(signupService.signup).not.toHaveBeenCalled();
	});

	test('requireApproval passes approved: false even when global approvalRequiredForSignup is false', async () => {
		const { usecase, signupService, signupIpRestrictionService, signupNotificationService } = createUsecase({
			meta: { approvalRequiredForSignup: false, emailRequiredForSignup: false },
			evaluateAndRecord: vi.fn().mockResolvedValue({
				decision: 'requireApproval',
				reasons: ['vpn'],
				normalizedIp: '198.51.100.2',
				country: 'US',
				asn: 14061,
				asnOrg: null,
				inviteBypassed: false,
				allowlisted: false,
				logId: 'log-approval',
			}),
		});

		const res = await usecase.signup({
			username: 'alice',
			password: 'password123',
			ip: '198.51.100.2',
		});

		expect(res).toEqual({ type: 'approvalPending' });
		expect(signupService.signup).toHaveBeenCalledWith(expect.objectContaining({
			username: 'alice',
			approved: false,
			forcedSignupApproval: true,
		}));
		expect(signupIpRestrictionService.attachUserToLog).toHaveBeenCalledWith('log-approval', 'u1');
		expect(signupNotificationService.sendApprovalPendingNotifications).toHaveBeenCalledWith(expect.objectContaining({
			networkRestriction: expect.objectContaining({
				reasons: ['vpn'],
				country: 'US',
				asn: 14061,
			}),
		}));
	});

	test('email validation requireApproval is stored on pending signup for later approval', async () => {
		const validateEmailDetailed = vi.fn().mockResolvedValue({
			available: true,
			reason: null,
			decision: 'requireApproval',
			riskReasons: ['dnsFailure'],
		});
		const { usecase, userPendingsRepository } = createUsecase({
			meta: { emailRequiredForSignup: true, approvalRequiredForSignup: false },
			validateEmailDetailed,
		});

		const res = await usecase.signup({
			username: 'alice',
			password: 'password123',
			emailAddress: 'alice@example.com',
			ip: '203.0.113.10',
		});

		expect(res).toEqual({ type: 'emailVerificationPending' });
		expect(userPendingsRepository.insertOne).toHaveBeenCalledWith(expect.objectContaining({
			forceApproval: true,
			signupEmailValidationReasons: ['dnsFailure'],
		}));
	});

	test('email validation runs when an address is provided even if email verification is not required', async () => {
		const validateEmailDetailed = vi.fn().mockResolvedValue({
			available: true,
			reason: null,
			decision: 'requireApproval',
			riskReasons: ['smtpCatchAll'],
		});
		const { usecase, signupNotificationService } = createUsecase({
			meta: { emailRequiredForSignup: false, approvalRequiredForSignup: false },
			validateEmailDetailed,
		});

		const res = await usecase.signup({
			username: 'alice',
			password: 'password123',
			emailAddress: 'alice@example.com',
			ip: '203.0.113.10',
		});

		expect(validateEmailDetailed).toHaveBeenCalledWith('alice@example.com');
		expect(res).toEqual({ type: 'approvalPending' });
		expect(signupNotificationService.sendApprovalPendingNotifications).toHaveBeenCalledWith(expect.objectContaining({
			emailValidationReasons: ['smtpCatchAll'],
		}));
	});

	test('registration gate rejection happens before expensive email validation', async () => {
		const validateEmailDetailed = vi.fn().mockResolvedValue({
			available: true,
			reason: null,
			decision: 'allow',
			riskReasons: [],
		});
		const { usecase, signupSlotService } = createUsecase({
			meta: { secondsPerSignup: 60, emailRequiredForSignup: true },
			validateEmailDetailed,
		});
		signupSlotService.reserve.mockResolvedValueOnce(null);

		await expect(usecase.signup({
			username: 'alice',
			password: 'password123',
			emailAddress: 'alice@example.com',
			ip: '203.0.113.10',
		})).rejects.toMatchObject({ statusCode: 429 });
		expect(validateEmailDetailed).not.toHaveBeenCalled();
	});

	test('signup slot reservation happens before expensive email validation', async () => {
		const validateEmailDetailed = vi.fn().mockResolvedValue({
			available: true,
			reason: null,
			decision: 'allow',
			riskReasons: [],
		});
		const { usecase, signupSlotService } = createUsecase({
			meta: { secondsPerSignup: 60, emailRequiredForSignup: true },
			validateEmailDetailed,
		});

		await usecase.signup({
			username: 'alice',
			password: 'password123',
			emailAddress: 'alice@example.com',
			ip: '203.0.113.10',
		});

		expect(signupSlotService.reserve).toHaveBeenCalledTimes(1);
		expect(validateEmailDetailed).toHaveBeenCalledTimes(1);
		expect(signupSlotService.reserve.mock.invocationCallOrder[0]).toBeLessThan(validateEmailDetailed.mock.invocationCallOrder[0]);
	});

	test('whitespace-only email is rejected when required and ignored when optional', async () => {
		const validateEmailDetailed = vi.fn().mockResolvedValue({
			available: true,
			reason: null,
			decision: 'allow',
			riskReasons: [],
		});
		const required = createUsecase({
			meta: { emailRequiredForSignup: true },
			validateEmailDetailed,
		});

		const rejected = await required.usecase.signup({
			username: 'alice',
			password: 'password123',
			emailAddress: '   ',
			ip: '203.0.113.10',
		});
		expect(rejected).toEqual({ type: 'rejected', statusCode: 400 });
		expect(validateEmailDetailed).not.toHaveBeenCalled();

		const optional = createUsecase({
			meta: { emailRequiredForSignup: false, approvalRequiredForSignup: false },
			validateEmailDetailed,
		});
		const res = await optional.usecase.signup({
			username: 'alice',
			password: 'password123',
			emailAddress: '   ',
			ip: '203.0.113.10',
		});
		expect(res.type).toBe('immediate');
		expect(validateEmailDetailed).not.toHaveBeenCalled();
	});

	test('approval signup stores the supplied email as unverified for the approval completion notice', async () => {
		const validateEmailDetailed = vi.fn().mockResolvedValue({
			available: true,
			reason: null,
			decision: 'requireApproval',
			riskReasons: ['smtpCatchAll'],
		});
		const { usecase, signupService } = createUsecase({
			meta: { emailRequiredForSignup: false, approvalRequiredForSignup: false },
			validateEmailDetailed,
		});

		const res = await usecase.signup({
			username: 'alice',
			password: 'password123',
			emailAddress: 'alice@example.com',
			ip: '203.0.113.10',
		});

		expect(res).toEqual({ type: 'approvalPending' });
		expect(signupService.signup).toHaveBeenCalledWith(expect.objectContaining({
			email: 'alice@example.com',
			emailVerified: false,
		}));
	});

	test('first user in the approval route receives an immediate approved session', async () => {
		const { usecase, signupService, signupNotificationService, userEntityService } = createUsecase({
			meta: { approvalRequiredForSignup: true, emailRequiredForSignup: false },
		});
		signupService.signup.mockResolvedValueOnce({
			account: { id: 'u1', username: 'alice', approved: true },
			secret: 'tok',
			isTheFirstUser: true,
		});

		const res = await usecase.signup({
			username: 'alice',
			password: 'password123',
			reason: 'first user',
			ip: '203.0.113.10',
		});

		expect(res.type).toBe('immediate');
		expect(userEntityService.pack).toHaveBeenCalledTimes(1);
		expect(signupNotificationService.sendApprovalPendingNotifications).not.toHaveBeenCalled();
	});

	test('signup uses reevaluated skipEmailAuth after email validation', async () => {
		const usersFindOneBy = vi.fn()
			.mockResolvedValueOnce({ id: 'inviter1', isSuspended: false })
			.mockResolvedValueOnce({ id: 'inviter1', isSuspended: true });
		const ticket = {
			id: 'ticket1',
			createdById: 'inviter1',
			skipApproval: false,
			skipEmailAuth: true,
			roleIds: [],
		};
		const { usecase, signupService, signupInvitationService, userPendingsRepository } = createUsecase({
			meta: { approvalRequiredForSignup: false, emailRequiredForSignup: true },
			canSkipInviteEmailAuth: true,
			usersFindOneBy,
			resolveAccess: vi.fn().mockResolvedValue({ type: 'ticket', ticket }),
		});
		signupInvitationService.findByCode.mockResolvedValue(ticket);

		const res = await usecase.signup({
			username: 'alice',
			password: 'password123',
			emailAddress: 'alice@example.com',
			invitationCode: 'invite',
			ip: '203.0.113.10',
		});

		expect(res).toEqual({ type: 'emailVerificationPending' });
		expect(userPendingsRepository.insertOne).toHaveBeenCalledTimes(1);
		expect(signupService.signup).not.toHaveBeenCalled();
	});

	test('signup reroutes to approval when inviter is suspended before immediate completion', async () => {
		const usersFindOneBy = vi.fn()
			.mockResolvedValueOnce({ id: 'inviter1', isSuspended: false })
			.mockResolvedValueOnce({ id: 'inviter1', isSuspended: false })
			.mockResolvedValueOnce({ id: 'inviter1', isSuspended: true });
		const ticket = {
			id: 'ticket1',
			createdById: 'inviter1',
			skipApproval: true,
			skipEmailAuth: false,
			roleIds: [],
		};
		const { usecase, signupService, signupInvitationService, userEntityService } = createUsecase({
			meta: { approvalRequiredForSignup: true, emailRequiredForSignup: false },
			canSkipInviteApproval: true,
			usersFindOneBy,
			resolveAccess: vi.fn().mockResolvedValue({ type: 'ticket', ticket }),
		});
		signupInvitationService.findByCode.mockResolvedValue(ticket);

		const res = await usecase.signup({
			username: 'alice',
			password: 'password123',
			invitationCode: 'invite',
			reason: 'please',
			ip: '203.0.113.10',
		});

		expect(res).toEqual({ type: 'approvalPending' });
		expect(signupService.signup).toHaveBeenCalledWith(expect.objectContaining({
			username: 'alice',
			approved: false,
		}));
		expect(userEntityService.pack).not.toHaveBeenCalled();
		expect(signupInvitationService.claimRegistrationTicket).toHaveBeenCalledTimes(1);
		expect(usersFindOneBy.mock.invocationCallOrder[2]).toBeGreaterThan(signupInvitationService.claimRegistrationTicket.mock.invocationCallOrder[0]);
	});

	test('signup releases a claimed ticket when the final inviter lookup fails', async () => {
		const usersFindOneBy = vi.fn()
			.mockResolvedValueOnce({ id: 'inviter1', isSuspended: false })
			.mockResolvedValueOnce({ id: 'inviter1', isSuspended: false })
			.mockRejectedValueOnce(new Error('lookup failed'));
		const ticket = {
			id: 'ticket1',
			createdById: 'inviter1',
			skipApproval: true,
			skipEmailAuth: false,
			roleIds: [],
		};
		const { usecase, signupService, signupInvitationService } = createUsecase({
			meta: { approvalRequiredForSignup: true, emailRequiredForSignup: false },
			canSkipInviteApproval: true,
			usersFindOneBy,
			resolveAccess: vi.fn().mockResolvedValue({ type: 'ticket', ticket }),
		});
		signupInvitationService.findByCode.mockResolvedValue(ticket);

		await expect(usecase.signup({
			username: 'alice',
			password: 'password123',
			invitationCode: 'invite',
			reason: 'please',
			ip: '203.0.113.10',
		})).rejects.toThrow('lookup failed');

		expect(signupInvitationService.releaseRegistrationTicket).toHaveBeenCalledWith(ticket);
		expect(signupService.signup).not.toHaveBeenCalled();
	});

	test('completePendingSignup passes approved: false and does not approve when forceApproval is true', async () => {
		const { usecase, signupService, usersRepository, signupNotificationService, signupIpRestrictionService } = createUsecase({
			meta: { approvalRequiredForSignup: false, emailRequiredForSignup: true },
			pendingUser: {
				id: 'p1',
				code: 'code123',
				username: 'alice',
				email: 'alice@example.com',
				password: 'hash',
				reason: '',
				roleIds: [],
				forceApproval: true,
				signupIpLogId: 'log1',
				signupInviteKind: null,
			},
		});
		signupIpRestrictionService.getLogSummary.mockResolvedValue({
			decision: 'requireApproval',
			reasons: ['vpn'],
			country: 'US',
			asn: 14061,
		});

		const res = await usecase.completePendingSignup('code123', { ip: '203.0.113.10' });

		expect(res).toEqual({ type: 'approvalPending' });
		expect(signupService.signup).toHaveBeenCalledWith(expect.objectContaining({
			username: 'alice',
			approved: false,
			forcedSignupApproval: true,
		}));
		expect(usersRepository.update).not.toHaveBeenCalledWith({ id: 'u1' }, { approved: true });
		expect(usersRepository.update).not.toHaveBeenCalledWith({ id: 'u1' }, { approved: false });
		expect(signupNotificationService.sendApprovalPendingNotifications).toHaveBeenCalledWith(expect.objectContaining({
			networkRestriction: expect.objectContaining({
				reasons: ['vpn'],
				country: 'US',
				asn: 14061,
			}),
		}));
	});

	test('completePendingSignup does not lock out the first user with forced approval', async () => {
		const { usecase, signupService, usersRepository, signupNotificationService } = createUsecase({
			meta: { approvalRequiredForSignup: false, emailRequiredForSignup: true },
		});
		signupService.signup.mockResolvedValueOnce({
			account: { id: 'u1', username: 'alice', approved: true },
			secret: 'tok',
			isTheFirstUser: true,
		});

		const res = await usecase.completePendingSignup('code123', { ip: '203.0.113.10' });

		expect(res).toEqual({ type: 'approved', account: expect.objectContaining({ id: 'u1' }) });
		expect(usersRepository.update).not.toHaveBeenCalledWith({ id: 'u1' }, expect.objectContaining({ approved: false }));
		expect(signupNotificationService.sendApprovalPendingNotifications).not.toHaveBeenCalled();
	});

	test('completePendingSignup drops ticket IP bypass when the linked ticket was deleted', async () => {
		const { usecase, signupIpRestrictionService } = createUsecase({
			pendingUser: {
				id: 'p1',
				code: 'code123',
				username: 'alice',
				email: 'alice@example.com',
				password: 'hash',
				reason: '',
				roleIds: [],
				forceApproval: true,
				signupIpLogId: 'log1',
				signupInviteKind: 'ticket',
			},
			pendingTicket: null,
		});

		await usecase.completePendingSignup('code123', { ip: '203.0.113.10' });

		expect(signupIpRestrictionService.evaluateAndRecord).toHaveBeenCalledWith(expect.objectContaining({
			inviteKind: null,
		}));
	});

	test('completePendingSignup keeps ticket IP bypass while the linked ticket exists', async () => {
		const { usecase, signupIpRestrictionService } = createUsecase({
			pendingUser: {
				id: 'p1',
				code: 'code123',
				username: 'alice',
				email: 'alice@example.com',
				password: 'hash',
				reason: '',
				roleIds: [],
				forceApproval: true,
				signupIpLogId: 'log1',
				signupInviteKind: 'ticket',
			},
			pendingTicket: { id: 'ticket1', pendingUserId: 'p1' },
		});

		await usecase.completePendingSignup('code123', { ip: '203.0.113.10' });

		expect(signupIpRestrictionService.evaluateAndRecord).toHaveBeenCalledWith(expect.objectContaining({
			inviteKind: 'ticket',
		}));
	});

	test('completePendingSignup reevaluates a suspended inviter before final approval', async () => {
		const usersFindOneBy = vi.fn()
			.mockResolvedValueOnce({ id: 'inviter1', isSuspended: false })
			.mockResolvedValueOnce({ id: 'inviter1', isSuspended: true });
		const { usecase, signupService, usersRepository, signupRoleAssignmentService } = createUsecase({
			meta: { approvalRequiredForSignup: true, emailRequiredForSignup: true },
			canSkipInviteApproval: true,
			usersFindOneBy,
			pendingUser: {
				id: 'p1',
				code: 'code123',
				username: 'alice',
				email: 'alice@example.com',
				password: 'hash',
				reason: '',
				roleIds: ['role1'],
				forceApproval: false,
				signupIpLogId: 'log1',
				signupInviteKind: 'ticket',
			},
			pendingTicket: {
				id: 'ticket1',
				pendingUserId: 'p1',
				createdById: 'inviter1',
				skipApproval: true,
				skipEmailAuth: false,
			},
		});

		signupService.signup.mockResolvedValueOnce({
			account: { id: 'u1', username: 'alice', approved: true },
			secret: 'tok',
		});

		const res = await usecase.completePendingSignup('code123', { ip: '203.0.113.10' });

		expect(res).toEqual({ type: 'approvalPending' });
		expect(signupService.signup).toHaveBeenCalledWith(expect.objectContaining({
			pendingApprovalRoleIds: ['role1'],
		}));
		expect((signupService.signup.mock.calls[0][0] as { approved?: boolean }).approved).toBeUndefined();
		expect(usersRepository.update).toHaveBeenCalledWith({ id: 'u1' }, { approved: false, forcedSignupApproval: true });
		expect(signupRoleAssignmentService.assignSignupRoles).not.toHaveBeenCalled();
		expect(usersRepository.update).not.toHaveBeenCalledWith({ id: 'u1' }, { approved: true });
	});

	test('completePendingSignup does not keep approval skip when ticket consumption fails', async () => {
		const { usecase, signupService, usersRepository, signupInvitationService, signupRoleAssignmentService } = createUsecase({
			meta: { approvalRequiredForSignup: true, emailRequiredForSignup: true },
			canSkipInviteApproval: true,
			usersFindOneBy: vi.fn().mockResolvedValue({ id: 'inviter1', isSuspended: false }),
			pendingUser: {
				id: 'p1',
				code: 'code123',
				username: 'alice',
				email: 'alice@example.com',
				password: 'hash',
				reason: '',
				roleIds: ['role1'],
				forceApproval: false,
				signupIpLogId: 'log1',
				signupInviteKind: 'ticket',
			},
			pendingTicket: {
				id: 'ticket1',
				pendingUserId: 'p1',
				createdById: 'inviter1',
				skipApproval: true,
				skipEmailAuth: false,
			},
		});
		signupInvitationService.consumeRegistrationTicket.mockResolvedValueOnce(false);
		signupService.signup.mockResolvedValueOnce({
			account: { id: 'u1', username: 'alice', approved: true },
			secret: 'tok',
		});

		const res = await usecase.completePendingSignup('code123', { ip: '203.0.113.10' });

		expect(res).toEqual({ type: 'approvalPending' });
		expect(usersRepository.update).toHaveBeenCalledWith({ id: 'u1' }, { approved: false, forcedSignupApproval: true });
		expect(signupRoleAssignmentService.assignSignupRoles).not.toHaveBeenCalled();
		expect(usersRepository.update).not.toHaveBeenCalledWith({ id: 'u1' }, { approved: true });
	});

	test('completePendingSignup rejects with 403 and keeps pending user when completion IP is blocked', async () => {
		const { usecase, signupService, userPendingsRepository } = createUsecase({
			evaluateAndRecord: vi.fn().mockResolvedValue({
				decision: 'block',
				reasons: ['tor'],
				normalizedIp: '198.51.100.9',
				country: 'US',
				asn: 14061,
				asnOrg: null,
				inviteBypassed: false,
				allowlisted: false,
				logId: 'log-block',
			}),
		});

		await expect(usecase.completePendingSignup('code123', { ip: '198.51.100.9' })).rejects.toBeInstanceOf(FastifyReplyError);
		expect(signupService.signup).not.toHaveBeenCalled();
		expect(userPendingsRepository.delete).not.toHaveBeenCalled();
	});
});
