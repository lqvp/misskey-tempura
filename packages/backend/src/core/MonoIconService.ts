/*
 * SPDX-FileCopyrightText: chan-mai
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { Inject, Injectable } from '@nestjs/common';
import type { UsersRepository } from '@/models/_.js';
import { MiDriveFile } from '@/models/DriveFile.js';
import { MiUser, type MiLocalUser } from '@/models/User.js';
import type { Packed } from '@/misc/json-schema.js';
import { createTemp } from '@/misc/create-temp.js';
import { loadSharp } from '@/misc/heavy-dependencies.js';
import { bindThis } from '@/decorators.js';
import Logger from '@/logger.js';
import { DriveService } from '@/core/DriveService.js';
import { DriveFileEntityService } from '@/core/entities/DriveFileEntityService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { AccountUpdateService } from '@/core/AccountUpdateService.js';
import { DI } from '@/di-symbols.js';
import type { DataSource, EntityManager } from 'typeorm';

const logger = new Logger('mono-icon');

const MONO_ICON_SIZE = 512;

export async function findUserFromPrimary(db: DataSource, userId: string): Promise<MiUser | null> {
	const runner = db.createQueryRunner('master');
	await runner.connect();
	try {
		return await runner.manager.findOneBy(MiUser, { id: userId });
	} finally {
		await runner.release();
	}
}

export type MonoIconPalette = {
	colors: string[];
	initial: string;
};

function hslToHex(h: number, s: number, l: number): string {
	const f = (n: number) => {
		const k = (n + h / 30) % 12;
		const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
		return Math.round(c * 255).toString(16).padStart(2, '0');
	};
	return `#${f(0)}${f(8)}${f(4)}`;
}

function generateHues(): number[] {
	const centers = Array.from({ length: 2 + Math.floor(Math.random() * 2) }, () => Math.random() * 360);
	const hues = Array.from({ length: 12 }, (_, i) => {
		if (Math.random() < 0.15) return Math.random() * 360;
		const c = centers[i % centers.length] ?? 0;
		return (c + (Math.random() - 0.5) * 80 + 360) % 360;
	});
	hues.sort((a, b) => a - b);
	return hues;
}

@Injectable()
export class MonoIconService {
	constructor(
		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		private driveService: DriveService,
		private driveFileEntityService: DriveFileEntityService,
		private userEntityService: UserEntityService,
		private globalEventService: GlobalEventService,
		private accountUpdateService: AccountUpdateService,
	) {}

	@bindThis
	public generatePalette(): MonoIconPalette {
		const colors = generateHues().map(h => hslToHex(h, 0.42 + Math.random() * 0.26, 0.83 + Math.random() * 0.08));
		return {
			colors,
			initial: colors[Math.floor(Math.random() * colors.length)] ?? '#eadcf0',
		};
	}

	@bindThis
	public normalizeColor(color: string): string {
		const hex = color.slice(1).toLowerCase();
		if (hex.length === 3) {
			return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`;
		}
		return `#${hex}`;
	}

	@bindThis
	private async renderPng(color: string): Promise<Buffer> {
		const r = parseInt(color.slice(1, 3), 16);
		const g = parseInt(color.slice(3, 5), 16);
		const b = parseInt(color.slice(5, 7), 16);
		const sharp = (await loadSharp()).default;
		return await sharp({
			create: {
				width: MONO_ICON_SIZE,
				height: MONO_ICON_SIZE,
				channels: 3,
				background: { r, g, b },
			},
		}).png().toBuffer();
	}

	@bindThis
	private async withMaster<T>(fn: (manager: EntityManager) => Promise<T>): Promise<T> {
		const runner = this.usersRepository.manager.dataSource.createQueryRunner('master');
		try {
			await runner.connect();
			return await fn(runner.manager);
		} finally {
			await runner.release();
		}
	}

	@bindThis
	private async packMe(user: MiUser): Promise<Packed<'MeDetailed'>> {
		return await this.userEntityService.pack(user, { id: user.id }, {
			schema: 'MeDetailed',
			includeSecrets: false,
		});
	}

	@bindThis
	private async packFromPrimary(userId: MiUser['id']): Promise<Packed<'MeDetailed'>> {
		return await this.packMe(await this.withMaster(manager => manager.getRepository(MiUser).findOneByOrFail({ id: userId })));
	}

	@bindThis
	private async notifyAndPack(userId: MiUser['id']): Promise<Packed<'MeDetailed'>> {
		// 通知未送信分を再試行時も再送する。変更が発生した適用成功時と、
		// 同一色の再適用（前回通知が失敗した場合の回復）で呼ぶ。
		this.globalEventService.publishInternalEvent('localUserUpdated', { id: userId });
		await this.accountUpdateService.publishToFollowers(userId).catch(err => {
			logger.warn(`Failed to deliver the mono icon change of ${userId}: ${err}`);
		});

		const packed = await this.packFromPrimary(userId);
		this.globalEventService.publishMainStream(userId, 'meUpdated', packed);

		return packed;
	}

	@bindThis
	private async savePng(user: MiLocalUser, color: string, png: Buffer): Promise<MiDriveFile> {
		const [path, cleanup] = await createTemp();
		try {
			await fs.writeFile(path, png);
			return await this.driveService.addFile({
				user,
				path,
				name: `mono-icon-${color.slice(1)}.png`,
				sensitive: false,
				force: true,
				generatedMonoIcon: true,
			});
		} finally {
			cleanup();
		}
	}

	@bindThis
	public async applyAvatar(user: MiLocalUser, opts: {
		color?: string | null;
		onlyIfUnset?: boolean;
	}): Promise<Packed<'MeDetailed'>> {
		const onlyIfUnset = opts.onlyIfUnset ?? false;

		const { user: current, avatarFile } = await this.withMaster(async manager => {
			const current = await manager.getRepository(MiUser).findOneByOrFail({ id: user.id });
			const avatarFile = current.avatarId == null ? null : await manager.getRepository(MiDriveFile).findOneBy({ id: current.avatarId });
			return { user: current, avatarFile };
		});

		if (onlyIfUnset && current.avatarId != null) {
			// 既存アイコンを維持するだけの経路。単色アイコン適用の再試行で
			// 通知が未送信のまま残っている場合だけ再送し、それ以外は通知しない。
			if (avatarFile?.name.startsWith('mono-icon-')) return await this.notifyAndPack(user.id);
			return await this.packFromPrimary(user.id);
		}

		const color = this.normalizeColor(opts.color ?? this.generatePalette().initial);
		const png = await this.renderPng(color);
		const md5 = createHash('md5').update(png).digest('hex');

		if (avatarFile?.md5 === md5) return await this.notifyAndPack(user.id);

		const file = await this.savePng(user, color, png);
		const avatarUrl = this.driveFileEntityService.getPublicUrl(file, 'avatar');
		const avatarBlurhash = file.blurhash;

		let updated: boolean;
		if (onlyIfUnset) {
			const result = await this.usersRepository.createQueryBuilder().update()
				.set({ avatarId: file.id, avatarUrl, avatarBlurhash })
				.where('id = :userId AND "avatarId" IS NULL', { userId: user.id })
				.execute();
			updated = (result.affected ?? 0) > 0;
		} else {
			const result = await this.usersRepository.update(user.id, { avatarId: file.id, avatarUrl, avatarBlurhash });
			updated = (result.affected ?? 0) > 0;
		}

		if (!updated) {
			// 条件付き更新に敗れた場合、今回生成したファイルはどこからも参照されない
			await this.driveService.deleteFileImmediately(file, false, user).catch(err => {
				logger.warn(`Failed to clean up unused mono icon file ${file.id}: ${err}`);
			});
			return await this.packFromPrimary(user.id);
		}

		return await this.notifyAndPack(user.id);
	}
}
