/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { PrimaryColumn, Entity, Index, JoinColumn, Column, ManyToOne } from 'typeorm';
import { id } from './util/id.js';
import { MiUser } from './User.js';

@Entity('registry_item')
@Index('UQ_registry_item_user_scope_key_null_domain', ['keyHash', 'scopeHash', 'userId'], { unique: true, where: '(domain IS NULL)' })
@Index('UQ_registry_item_user_domain_scope_key', ['domainHash', 'keyHash', 'scopeHash', 'userId'], { unique: true, where: '(domain IS NOT NULL)' })
export class MiRegistryItem {
	@PrimaryColumn(id())
	public id: string;

	@Column('timestamp with time zone', {
		comment: 'The updated date of the RegistryItem.',
	})
	public updatedAt: Date;

	@Column('integer', {
		default: 1,
		comment: 'The revision of the RegistryItem.',
	})
	public revision: number;

	@Column('timestamp with time zone', {
		nullable: true,
		comment: 'The deleted date of the RegistryItem.',
	})
	public deletedAt: Date | null;

	@Column('varchar', {
		length: 64,
		comment: 'The SHA-256 hash of the key.',
	})
	public keyHash: string;

	@Column('varchar', {
		length: 64,
		comment: 'The SHA-256 hash of the canonical scope.',
	})
	public scopeHash: string;

	@Column('varchar', {
		length: 64,
		nullable: true,
		comment: 'The SHA-256 hash of the domain.',
	})
	public domainHash: string | null;

	@Index()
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

	@Column('varchar', {
		length: 1024,
		comment: 'The key of the RegistryItem.',
	})
	public key: string;

	@Column('jsonb', {
		default: {}, nullable: true,
		comment: 'The value of the RegistryItem.',
	})
	public value: any | null;

	@Index()
	@Column('varchar', {
		length: 1024, array: true, default: '{}',
	})
	public scope: string[];

	// サードパーティアプリに開放するときのためのカラム
	@Index()
	@Column('varchar', {
		length: 512, nullable: true,
	})
	public domain: string | null;
}
