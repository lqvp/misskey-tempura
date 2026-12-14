/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { PrimaryColumn, Entity, Index, Column, ManyToOne, JoinColumn } from 'typeorm';
import { id } from './util/id.js';
import { MiUser } from './User.js';
import type { SignupIpAction, SignupIpReason } from '@/misc/signup-ip-policy.js';

@Entity('signup_ip_log')
export class MiSignupIpLog {
	@PrimaryColumn(id())
	public id: string;

	@Index('IDX_signup_ip_log_createdAt')
	@Column('timestamp with time zone')
	public createdAt: Date;

	@Column('varchar', {
		length: 128,
	})
	public ip: string;

	@Index('IDX_signup_ip_log_ipPrefixHash')
	@Column('varchar', {
		length: 64,
		nullable: true,
	})
	public ipPrefixHash: string | null;

	@Column('varchar', {
		length: 2,
		nullable: true,
	})
	public country: string | null;

	@Column('bigint', {
		nullable: true,
		transformer: {
			to: (value: number | null) => value,
			from: (value: string | number | null) => value == null ? null : Number(value),
		},
	})
	public asn: number | null;

	@Column('varchar', {
		length: 32,
		array: true,
		default: '{}',
	})
	public reasons: SignupIpReason[];

	@Index('IDX_signup_ip_log_decision')
	@Column('varchar', {
		length: 16,
	})
	public decision: Exclude<SignupIpAction, 'allow'>;

	@Column('boolean', {
		default: false,
	})
	public inviteBypassed: boolean;

	@Index('IDX_signup_ip_log_userId')
	@Column({
		...id(),
		nullable: true,
	})
	public userId: MiUser['id'] | null;

	@ManyToOne(() => MiUser, {
		onDelete: 'SET NULL',
	})
	@JoinColumn()
	public user: MiUser | null;
}
