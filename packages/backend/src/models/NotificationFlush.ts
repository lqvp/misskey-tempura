/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { id } from './util/id.js';
import { MiUser } from './User.js';

/**
 * 通知の全削除境界。Redis のスナップショット復元後も、
 * 削除済み通知が backfill で復活しないよう PostgreSQL に保存する。
 */
@Entity('notification_flush')
export class MiNotificationFlush {
	@PrimaryColumn({
		...id(),
		comment: 'The user ID whose notifications were flushed.',
	})
	public userId: MiUser['id'];

	@ManyToOne(() => MiUser, {
		onDelete: 'CASCADE',
	})
	@JoinColumn()
	public user: MiUser | null;

	@Column('timestamp with time zone', {
		comment: 'The time when all notifications for the user were flushed.',
	})
	public flushedAt: Date;
}
