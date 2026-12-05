/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { PrimaryColumn, Entity, Index, Column, ManyToOne, JoinColumn, OneToOne } from 'typeorm';
import { id } from '@/models/util/id.js';
import { MiUser } from '@/models/User.js';

@Entity('registration_ticket')
export class MiRegistrationTicket {
	@PrimaryColumn(id())
	public id: string;

	@Index({ unique: true })
	@Column('varchar', {
		length: 64,
	})
	public code: string;

	@Column('timestamp with time zone', {
		nullable: true,
	})
	public expiresAt: Date | null;

	@ManyToOne(() => MiUser, {
		onDelete: 'CASCADE',
	})
	@JoinColumn()
	public createdBy: MiUser | null;

	@Index()
	@Column({
		...id(),
		nullable: true,
	})
	public createdById: MiUser['id'] | null;

	@OneToOne(() => MiUser, {
		onDelete: 'CASCADE',
	})
	@JoinColumn()
	public usedBy: MiUser | null;

	@Index()
	@Column({
		...id(),
		nullable: true,
	})
	public usedById: MiUser['id'] | null;

	@Column('timestamp with time zone', {
		nullable: true,
	})
	public usedAt: Date | null;

	@Column('varchar', {
		length: 32,
		nullable: true,
	})
	public pendingUserId: string | null;

	@Column('varchar', {
		length: 256,
		nullable: true,
	})
	public description: string | null;

	@Column('boolean', {
		default: false,
	})
	public	skipEmailAuth: boolean;

	@Column('boolean', {
		default: false,
	})
	public skipApproval: boolean;

	// 登録完了時に自動付与するロールのID一覧
	@Column('varchar', {
		length: 128, array: true, default: '{}',
	})
	public roleIds: string[];
}
