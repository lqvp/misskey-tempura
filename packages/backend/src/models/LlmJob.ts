/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { id } from './util/id.js';
import { MiUser } from './User.js';

export const llmJobStatuses = ['queued', 'running', 'succeeded', 'failed', 'canceled', 'expired'] as const;
export type LlmJobStatus = typeof llmJobStatuses[number];

export const llmJobUpstreamOutcomes = ['notSent', 'sentOrUnknown', 'succeeded'] as const;
export type LlmJobUpstreamOutcome = typeof llmJobUpstreamOutcomes[number];

@Entity('llm_job')
export class MiLlmJob {
	@PrimaryColumn(id())
	public id: string;

	@Index('IDX_LLM_JOB_USER_ID')
	@Column(id())
	public userId: string;

	@ManyToOne(() => MiUser, {
		onDelete: 'CASCADE',
	})
	@JoinColumn()
	public user: MiUser | null;

	@Column('varchar', {
		length: 64,
	})
	public purpose: string;

	@Index('IDX_LLM_JOB_STATUS')
	@Column('varchar', {
		length: 32,
	})
	public status: LlmJobStatus;

	@Column('text', {
		nullable: true,
	})
	public inputText: string | null;

	@Column('text', {
		nullable: true,
	})
	public prompt: string | null;

	@Column('jsonb', {
		nullable: true,
	})
	public fileUris: string[] | null;

	@Column('jsonb', {
		nullable: true,
	})
	public result: Record<string, any> | null;

	@Column('varchar', {
		length: 128,
		nullable: true,
	})
	public errorCode: string | null;

	@Column('text', {
		nullable: true,
	})
	public errorMessage: string | null;

	@Column('varchar', {
		length: 32,
		nullable: true,
	})
	public upstreamOutcome: LlmJobUpstreamOutcome | null;

	@Column('varchar', {
		length: 512,
		nullable: true,
	})
	public model: string | null;

	@Column('varchar', {
		length: 64,
		nullable: true,
	})
	public expectedDestinationId: string | null;

	@Column('boolean', {
		default: false,
	})
	public cancelRequested: boolean;

	@Column('timestamp with time zone')
	public createdAt: Date;

	@Column('timestamp with time zone')
	public updatedAt: Date;

	@Column('timestamp with time zone', {
		nullable: true,
	})
	public startedAt: Date | null;

	@Column('timestamp with time zone', {
		nullable: true,
	})
	public finishedAt: Date | null;

	@Index('IDX_LLM_JOB_EXPIRES_AT')
	@Column('timestamp with time zone')
	public expiresAt: Date;
}
