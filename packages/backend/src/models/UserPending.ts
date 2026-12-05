/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { PrimaryColumn, Entity, Index, Column } from 'typeorm';
import { id } from '@/models/util/id.js';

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
}
