/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Column, Entity, PrimaryColumn, Unique } from 'typeorm';
import { id } from '@/models/util/id.js';

@Entity('llm_usage_daily')
@Unique('UQ_llm_usage_daily_dimensions', ['date', 'userId', 'purpose', 'model'])
export class MiLlmUsageDaily {
	@PrimaryColumn(id())
	public id: string;

	@Column('date')
	public date: string;

	@Column('varchar', { length: 32 })
	public userId: string;

	@Column('varchar', { length: 64 })
	public purpose: string;

	@Column('varchar', { length: 512 })
	public model: string;

	@Column('bigint', { default: 0 })
	public requests: string;

	@Column('bigint', { default: 0 })
	public successes: string;

	@Column('bigint', { default: 0 })
	public failures: string;

	@Column('bigint', { default: 0 })
	public inputTokens: string;

	@Column('bigint', { default: 0 })
	public inputTokenSamples: string;

	@Column('bigint', { default: 0 })
	public outputTokens: string;

	@Column('bigint', { default: 0 })
	public outputTokenSamples: string;

	@Column('bigint', { default: 0 })
	public thinkingTokens: string;

	@Column('bigint', { default: 0 })
	public thinkingTokenSamples: string;

	@Column('bigint', { default: 0 })
	public cachedTokens: string;

	@Column('bigint', { default: 0 })
	public cachedTokenSamples: string;

	@Column('bigint', { default: 0 })
	public totalTokens: string;

	@Column('bigint', { default: 0 })
	public totalTokenSamples: string;
}
