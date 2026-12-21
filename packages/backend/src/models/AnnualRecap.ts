/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, Unique } from 'typeorm';
import { id } from './util/id.js';
import { MiDriveFile } from './DriveFile.js';
import { MiUser } from './User.js';

@Entity('annual_recap')
@Unique('UQ_annual_recap_dimensions', ['userId', 'year', 'includeFollowers'])
export class MiAnnualRecap {
	@PrimaryColumn(id())
	public id: string;

	@Column({
		...id(),
		comment: 'The owner ID.',
	})
	public userId: MiUser['id'];

	@ManyToOne(() => MiUser, {
		onDelete: 'CASCADE',
	})
	@JoinColumn()
	public user: MiUser | null;

	@Column('integer')
	public year: number;

	@Column('boolean')
	public includeFollowers: boolean;

	@Column('timestamp with time zone')
	public generatedAt: Date;

	@Column('jsonb')
	public payload: Record<string, unknown>;

	@Column({
		...id(),
		nullable: true,
	})
	public imageFileId: MiDriveFile['id'] | null;

	@ManyToOne(() => MiDriveFile, {
		onDelete: 'SET NULL',
	})
	@JoinColumn()
	public imageFile: MiDriveFile | null;

	@Column('timestamp with time zone', {
		nullable: true,
	})
	public imageGeneratedAt: Date | null;

	@Column('timestamp with time zone', {
		nullable: true,
	})
	public imageStatsGeneratedAt: Date | null;

	@Column('varchar', {
		length: 64,
		nullable: true,
	})
	public imageStatsHash: string | null;

	@Column('varchar', {
		length: 64,
		nullable: true,
	})
	public imageTimeZone: string | null;
}
