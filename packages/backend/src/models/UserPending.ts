/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { PrimaryColumn, Entity, Index, Column } from 'typeorm';
import { id } from './util/id.js';
import type { SignupIpInviteBypassTarget } from '@/misc/signup-ip-policy.js';
import type { EmailValidationRiskReason } from '@/misc/email-validation-policy.js';

@Entity('user_pending')
export class MiUserPending {
	@PrimaryColumn(id())
	public id: string;

	@Index({ unique: true })
	@Column('varchar', {
		length: 128,
	})
	public code: string;

	@Column('varchar', {
		length: 128,
	})
	public username: string;

	@Column('varchar', {
		length: 128,
	})
	public email: string;

	@Column('varchar', {
		length: 128,
	})
	public password: string;

	@Column('varchar', {
		length: 1000,
	})
	public reason: string;

	// 登録完了時に自動付与するロールのID一覧 (申込時点のスナップショット)
	@Column('varchar', {
		length: 128, array: true, default: '{}',
	})
	public roleIds: string[];

	// 登録時IP制限のソフトブロック等で承認制を強制する場合に true
	@Column('boolean', {
		default: false,
	})
	public forceApproval: boolean;

	@Column({
		...id(),
		nullable: true,
	})
	public signupIpLogId: string | null;

	@Column('varchar', {
		length: 32,
		nullable: true,
	})
	public signupInviteKind: SignupIpInviteBypassTarget | null;

	// メール検証ポリシーで承認制送りになった理由 (申込時点のスナップショット)
	@Column('varchar', {
		length: 32,
		array: true,
		default: '{}',
	})
	public signupEmailValidationReasons: EmailValidationRiskReason[];
}
