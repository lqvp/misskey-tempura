/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import type { Config } from '@/config.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { DI } from '@/di-symbols.js';
import type { AvatarDecorationsRepository } from '@/models/_.js';
import { AvatarDecorationService } from '@/core/AvatarDecorationService.js';
import { SystemDriveFileService } from '@tempura/backend/core/SystemDriveFileService.js';
import type { EnsureSystemDriveFileResult } from '@tempura/backend/core/SystemDriveFileService.js';
import { validateRemoteUrl } from '@tempura/backend/misc/validate-remote-url.js';
import { ApiError } from '@/server/api/error.js';

export const meta = {
	tags: ['admin'],

	requireCredential: true,
	requiredRolePolicy: 'canManageAvatarDecorations',
	kind: 'write:admin:avatar-decorations',

	errors: {
		invalidRemoteUrl: {
			message: 'The decoration url points at a non-public host or invalid target.',
			code: 'INVALID_REMOTE_URL',
			id: '7c4b2d1e-6a5f-4b3c-8d7e-9f0a1b2c3d4e',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		id: { type: 'string', format: 'misskey:id' },
		name: { type: 'string', minLength: 1 },
		description: { type: 'string' },
		url: { type: 'string', minLength: 1 },
		roleIdsThatCanBeUsedThisDecoration: { type: 'array', items: {
			type: 'string',
		} },
		category: { type: 'string', nullable: true },
	},
	required: ['id'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.avatarDecorationsRepository)
		private avatarDecorationsRepository: AvatarDecorationsRepository,
		@Inject(DI.config)
		private config: Config,
		private avatarDecorationService: AvatarDecorationService,
		private systemDriveFileService: SystemDriveFileService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const current = await this.avatarDecorationsRepository.findOneBy({ id: ps.id });
			let fileUrl: string | undefined;
			let uploadResult: EnsureSystemDriveFileResult | null = null;

			if (typeof ps.url === 'string' && ps.url !== current?.url) {
				// SSRFガード: canManageAvatarDecorations ポリシー保持者なら管理者でなくても
				// 到達できるため、サーバーによる外部URL取得の前にプライベート/ループバック宛を拒否する
				if (!await validateRemoteUrl(ps.url, this.config)) {
					throw new ApiError(meta.errors.invalidRemoteUrl);
				}

				uploadResult = await this.systemDriveFileService.ensureSystemFile({
					url: ps.url,
				});
				fileUrl = uploadResult.file.url;
			}
			try {
				await this.avatarDecorationService.update(ps.id, {
					name: ps.name,
					description: ps.description,
					url: fileUrl,
					roleIdsThatCanBeUsedThisDecoration: ps.roleIdsThatCanBeUsedThisDecoration,
					category: ps.category,
				}, me);
			} catch (err) {
				if (uploadResult != null) {
					await this.systemDriveFileService.discardCreatedFile(uploadResult);
				}
				throw err;
			}

			if (uploadResult != null) {
				await this.systemDriveFileService.commitSystemFileReference(uploadResult);
			}

			if (uploadResult != null && current != null) {
				await this.systemDriveFileService.deleteUnreferencedSystemFilesByUrls([current.url]);
			}
		});
	}
}
