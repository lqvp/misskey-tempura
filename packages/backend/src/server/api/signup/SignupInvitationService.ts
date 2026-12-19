/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { IsNull, LessThanOrEqual } from 'typeorm';
import { DI } from '@/di-symbols.js';
import { IdService } from '@/core/IdService.js';
import { bindThis } from '@/decorators.js';
import { resolveStaticSignupCode } from '@/misc/normalize-signup-passphrase.js';
import type { MiMeta, RegistrationTicketsRepository, UserPendingsRepository } from '@/models/_.js';
import type { MiRegistrationTicket } from '@/models/RegistrationTicket.js';
import type { MiUser } from '@/models/User.js';
import type { SignupAccess } from './SignupFlowTypes.js';
import type { FindOptionsWhere } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity.js';

export const invitationCodeMailTimeoutMs = 1000 * 60 * 30;

@Injectable()
export class SignupInvitationService {
	constructor(
		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.registrationTicketsRepository)
		private registrationTicketsRepository: RegistrationTicketsRepository,

		@Inject(DI.userPendingsRepository)
		private userPendingsRepository: UserPendingsRepository,

		private idService: IdService,
	) {
	}

	@bindThis
	public async resolveAccess(invitationCode: unknown): Promise<SignupAccess> {
		const staticCodeKind = resolveStaticSignupCode(invitationCode, this.meta.fixedInviteCode, this.meta.signupPassphrase);
		if (staticCodeKind != null) return { type: 'static', codeKind: staticCodeKind };

		if (invitationCode && typeof invitationCode === 'string') {
			const ticket = await this.registrationTicketsRepository.findOneBy({ code: invitationCode });
			if (ticket != null) return { type: 'ticket', ticket };
		}

		return { type: 'none' };
	}

	@bindThis
	public isExpired(ticket: MiRegistrationTicket, now = new Date()): boolean {
		return ticket.expiresAt != null && ticket.expiresAt < now;
	}

	@bindThis
	public canBypassSignupInterval(ticket: MiRegistrationTicket): boolean {
		return ticket.usedBy == null
			&& (ticket.expiresAt == null || ticket.expiresAt > new Date())
			&& (ticket.usedAt == null || ticket.usedAt.getTime() + invitationCodeMailTimeoutMs < Date.now());
	}

	/**
	 * 招待コードを使用中として確保する。
	 * 確保できた場合は true、既に他のリクエストが消費していた場合は false。
	 */
	@bindThis
	public async claimRegistrationTicket(ticket: MiRegistrationTicket): Promise<boolean> {
		const where: FindOptionsWhere<MiRegistrationTicket>[] = [
			{ id: ticket.id, usedById: IsNull(), usedAt: IsNull() },
		];

		// メアド認証が有効の場合、認証されないままメール送信から30分経過したコードは再び使用できる
		if (this.meta.emailRequiredForSignup) {
			where.push({
				id: ticket.id,
				usedById: IsNull(),
				usedAt: LessThanOrEqual(new Date(Date.now() - invitationCodeMailTimeoutMs)),
				// pendingUser は usedAt より後に作られるので、usedAt 起点だと pendingUser の有効期限内に再使用できてしまう
				pendingUserId: IsNull(),
			});
		}

		const result = await this.registrationTicketsRepository.update(where, {
			usedAt: new Date(),
		});

		if ((result.affected ?? 0) > 0) return true;

		// 期限切れの pendingUser に紐付いたままのコードは、紐付けを解除してから確保し直す
		if (this.meta.emailRequiredForSignup) {
			const stale = await this.registrationTicketsRepository.findOneBy({
				id: ticket.id,
				usedById: IsNull(),
			});
			if (stale?.pendingUserId != null) {
				const pending = await this.userPendingsRepository.findOneBy({ id: stale.pendingUserId });
				const pendingExpired = pending == null
					|| this.idService.parse(pending.id).date.getTime() + invitationCodeMailTimeoutMs < Date.now();
				if (pendingExpired) {
					const detached = await this.registrationTicketsRepository.update({
						id: stale.id,
						pendingUserId: stale.pendingUserId,
						usedById: IsNull(),
					}, { pendingUserId: null });
					if ((detached.affected ?? 0) === 0) return false;
					if (pending != null) await this.userPendingsRepository.delete({ id: pending.id });
					return await this.claimRegistrationTicket(ticket);
				}
			}
		}

		return false;
	}

	/**
	 * claimRegistrationTicket で確保した招待コードを未使用に戻す。
	 * 既にアカウントと紐付いた (= 消費が確定した) コードは戻さない。
	 */
	@bindThis
	public async releaseRegistrationTicket(ticket: MiRegistrationTicket): Promise<void> {
		await this.registrationTicketsRepository.update({
			id: ticket.id,
			usedById: IsNull(),
		}, {
			usedAt: null,
			pendingUserId: null,
		});
	}

	@bindThis
	public async linkPendingUser(ticket: MiRegistrationTicket, pendingUserId: string): Promise<void> {
		await this.registrationTicketsRepository.update(ticket.id, {
			pendingUserId,
		});
	}

	@bindThis
	public async consumeRegistrationTicket(
		ticket: MiRegistrationTicket,
		account: MiUser,
		options: { refreshUsedAt?: boolean; clearPendingUser?: boolean } = {},
	): Promise<boolean> {
		const values: QueryDeepPartialEntity<MiRegistrationTicket> = {
			usedBy: account,
			usedById: account.id,
		};
		if (options.refreshUsedAt) values.usedAt = new Date();
		if (options.clearPendingUser) values.pendingUserId = null;

		const result = await this.registrationTicketsRepository.update({
			id: ticket.id,
			usedById: IsNull(),
		}, values);
		return (result.affected ?? 0) > 0;
	}

	@bindThis
	public async findByCode(code: string): Promise<MiRegistrationTicket | null> {
		return await this.registrationTicketsRepository.findOneBy({ code });
	}

	@bindThis
	public async findByPendingUserId(pendingUserId: string): Promise<MiRegistrationTicket | null> {
		return await this.registrationTicketsRepository.findOneBy({ pendingUserId });
	}
}
