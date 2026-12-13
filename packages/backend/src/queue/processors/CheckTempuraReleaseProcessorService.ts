/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import type { OnApplicationBootstrap } from '@nestjs/common';
import { In } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { MiMeta } from '@/models/Meta.js';
import type { UsersRepository } from '@/models/_.js';
import type Logger from '@/logger.js';
import { bindThis } from '@/decorators.js';
import { NotificationService } from '@/core/NotificationService.js';
import { QueueService } from '@/core/QueueService.js';
import { RoleService } from '@/core/RoleService.js';
import { TempuraReleaseCheckService } from '@/core/TempuraReleaseCheckService.js';
import { permissionGroupSatisfiesModerationRequirement } from '@/core/RoleAuthorizationPolicy.js';
import { QueueLoggerService } from '../QueueLoggerService.js';

@Injectable()
export class CheckTempuraReleaseProcessorService implements OnApplicationBootstrap {
	private logger: Logger;

	constructor(
		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		private notificationService: NotificationService,
		private queueService: QueueService,
		private roleService: RoleService,
		private tempuraReleaseCheckService: TempuraReleaseCheckService,
		private queueLoggerService: QueueLoggerService,
	) {
		this.logger = this.queueLoggerService.logger.createSubLogger('check-tempura-release');
	}

	@bindThis
	public async onApplicationBootstrap(): Promise<void> {
		try {
			await this.queueService.systemQueue.add('checkTempuraRelease', {}, {
				jobId: 'checkTempuraRelease-oneshot',
				removeOnComplete: true,
				removeOnFail: true,
			});
		} catch (err) {
			this.logger.warn(`failed to enqueue the initial Misskey-tempura release check: ${err}`);
		}
	}

	private async getAdministratorRecipients() {
		const roles = await this.roleService.getRoles();
		const administratorRoles = roles.filter(role => permissionGroupSatisfiesModerationRequirement(role.permissionGroup, 'administrator'));
		const roleUsers = await Promise.all(administratorRoles.map(role => this.roleService.getRoleUsers(role.id)));
		const ids = new Set(roleUsers.flat().map(user => user.id));
		if (this.meta.rootUserId != null) ids.add(this.meta.rootUserId);

		return ids.size > 0 ? await this.usersRepository.findBy({ id: In([...ids]) }) : [];
	}

	@bindThis
	public async process(): Promise<void> {
		this.logger.info('Checking Misskey-tempura releases...');
		const state = await this.tempuraReleaseCheckService.checkNow();

		if (state.status !== 'outdated' || state.latestVersion == null) {
			this.logger.info(`Misskey-tempura release status: ${state.status}`);
			return;
		}

		if (await this.tempuraReleaseCheckService.hasClaimedNotification(state.latestVersion)) {
			this.logger.info(`Misskey-tempura ${state.latestVersion} was already notified.`);
			return;
		}

		const administrators = await this.getAdministratorRecipients();
		if (administrators.length === 0) {
			this.logger.info('No administrators found for Misskey-tempura update notification.');
			return;
		}

		if (!await this.tempuraReleaseCheckService.claimNotification(state.latestVersion)) {
			this.logger.info(`Misskey-tempura ${state.latestVersion} was already notified.`);
			return;
		}

		const releaseUrl = state.releaseUrl ?? 'https://github.com/lqvp/misskey-tempura/releases';
		for (const administrator of administrators) {
			this.notificationService.createNotification(administrator.id, 'app', {
				appAccessTokenId: null,
				customHeader: '[Misskey-tempura] 更新があります',
				customBody: `新しい Misskey-tempura v${state.latestVersion} が公開されています。\n現在: v${state.currentVersion ?? 'unknown'}\n${releaseUrl}`,
				customIcon: this.meta.iconUrl,
			});
		}

		this.logger.succ(`Misskey-tempura ${state.latestVersion} is available; notified ${administrators.length} administrator(s).`);
	}
}
