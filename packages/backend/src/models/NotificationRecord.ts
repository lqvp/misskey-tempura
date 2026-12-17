/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { id } from './util/id.js';
import { MiUser } from './User.js';
import type { MiNotification } from './Notification.js';

/**
 * 通知の永続化レコード。
 * config の notificationsPersistToDb または meta の persistNotificationsToDb が
 * 有効な場合のみ、Redis Stream への書き込みと併せて二重書きされる。
 */
@Entity('notification')
@Index('IDX_notification_notifieeId_id', ['notifieeId', 'id'])
export class MiNotificationRecord {
	@PrimaryColumn(id())
	public id: string;

	@Column({
		...id(),
		comment: 'The recipient user ID of the notification.',
	})
	public notifieeId: MiUser['id'];

	@ManyToOne(() => MiUser, {
		onDelete: 'CASCADE',
	})
	@JoinColumn()
	public notifiee: MiUser | null;

	@Column('timestamp with time zone', {
		comment: 'The created date of the notification.',
	})
	public createdAt: Date;

	@Column('varchar', {
		length: 128,
		comment: 'The type of the notification.',
	})
	public type: MiNotification['type'];

	/**
	 * Redis Stream に保存されるのと同じ通知オブジェクト全体のJSON。
	 */
	@Column('jsonb')
	public data: MiNotification;
}
