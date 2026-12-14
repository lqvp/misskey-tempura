/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { In, LessThan } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { AntennasRepository, MiMeta, RoleAssignmentsRepository, SignupIpLogsRepository, UserIpsRepository, UserLoginContextsRepository } from '@/models/_.js';
import type { MiAntenna } from '@/models/Antenna.js';
import type Logger from '@/logger.js';
import { bindThis } from '@/decorators.js';
import { IdService } from '@/core/IdService.js';
import type { Config } from '@/config.js';
import { ReversiService } from '@/core/ReversiService.js';
import { LlmUsageService } from '@/core/LlmUsageService.js';
import { LlmJobService } from '@/core/LlmJobService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { QueueLoggerService } from '../QueueLoggerService.js';
import type * as Bull from 'bullmq';

@Injectable()
export class CleanProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.userIpsRepository)
		private userIpsRepository: UserIpsRepository,

		@Inject(DI.antennasRepository)
		private antennasRepository: AntennasRepository,

		@Inject(DI.roleAssignmentsRepository)
		private roleAssignmentsRepository: RoleAssignmentsRepository,

		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.userLoginContextsRepository)
		private userLoginContextsRepository: UserLoginContextsRepository,

		@Inject(DI.signupIpLogsRepository)
		private signupIpLogsRepository: SignupIpLogsRepository,

		private queueLoggerService: QueueLoggerService,
		private reversiService: ReversiService,
		private llmUsageService: LlmUsageService,
		private llmJobService: LlmJobService,
		private globalEventService: GlobalEventService,
		private idService: IdService,
	) {
		this.logger = this.queueLoggerService.logger.createSubLogger('clean');
	}

	@bindThis
	public async process(): Promise<void> {
		this.logger.info('Cleaning...');

		this.userIpsRepository.delete({
			createdAt: LessThan(new Date(Date.now() - (1000 * 60 * 60 * 24 * 90))),
		});

		// 180日使われていないログイン環境の学習データを削除
		await this.userLoginContextsRepository.delete({
			lastSeenAt: LessThan(new Date(Date.now() - (1000 * 60 * 60 * 24 * 180))),
		});

		// 保持期間を超えた登録時IP制限ログを削除
		const signupIpRetentionDays = Math.max(1, this.meta.signupIpLogRetentionDays || 30);
		await this.signupIpLogsRepository.delete({
			createdAt: LessThan(new Date(Date.now() - (1000 * 60 * 60 * 24 * signupIpRetentionDays))),
		});

		// 使われてないアンテナを停止
		if (this.config.deactivateAntennaThreshold > 0) {
			// 停止したアンテナをイベントで通知する。
			// 通知しないと DB は isActive=false なのにプロセス内キャッシュは配信を続け、
			// 再起動した途端に突然止まる (DBとキャッシュの不整合) ため
			// 選択と更新を1文で行い、実際に無効化された行だけを通知する
			// (先に読んでから更新すると、読み込みと更新の間に lastUsedAt が更新された
			// アンテナに対して誤って無効化を通知してしまう)
			const deactivatedAntennas = await this.antennasRepository.createQueryBuilder('antenna')
				.update()
				.set({ isActive: false })
				.where('"isActive" = :active AND "lastUsedAt" < :threshold', { active: true, threshold: new Date(Date.now() - this.config.deactivateAntennaThreshold) })
				.returning('*')
				.execute()
				.then((response) => (response.raw ?? []) as MiAntenna[]);
			for (const antenna of deactivatedAntennas) {
				this.globalEventService.publishInternalEvent('antennaUpdated', { ...antenna, isActive: false });
			}
		}

		const expiredRoleAssignments = await this.roleAssignmentsRepository.createQueryBuilder('assign')
			.where('assign.expiresAt IS NOT NULL')
			.andWhere('assign.expiresAt < :now', { now: new Date() })
			.getMany();

		if (expiredRoleAssignments.length > 0) {
			await this.roleAssignmentsRepository.delete({
				id: In(expiredRoleAssignments.map(x => x.id)),
			});
		}

		this.reversiService.cleanOutdatedGames();

		await this.llmUsageService.cleanup();
		await this.llmJobService.expireTimedOutActiveJobs();
		await this.llmJobService.deleteExpiredTerminalJobs();

		this.logger.succ('Cleaned.');
	}
}
