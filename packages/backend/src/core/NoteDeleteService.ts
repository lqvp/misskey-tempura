/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable, Inject } from '@nestjs/common';
import type { MiUser } from '@/models/User.js';
import type { MiNote } from '@/models/Note.js';
import type { InstancesRepository, MiMeta, NotesRepository, UsersRepository } from '@/models/_.js';
import { FederatedInstanceService } from '@/core/FederatedInstanceService.js';
import { DI } from '@/di-symbols.js';
import NotesChart from '@/core/chart/charts/notes.js';
import PerUserNotesChart from '@/core/chart/charts/per-user-notes.js';
import InstanceChart from '@/core/chart/charts/instance.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { IdService } from '@/core/IdService.js';
import { NoteWithdrawalService, type NoteWithdrawalUser } from '@tempura/backend/core/NoteWithdrawalService.js';

@Injectable()
export class NoteDeleteService {
	constructor(
		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,

		@Inject(DI.instancesRepository)
		private instancesRepository: InstancesRepository,

		private userEntityService: UserEntityService,
		private federatedInstanceService: FederatedInstanceService,
		private moderationLogService: ModerationLogService,
		private notesChart: NotesChart,
		private perUserNotesChart: PerUserNotesChart,
		private instanceChart: InstanceChart,
		private idService: IdService,
		private noteWithdrawalService: NoteWithdrawalService,
	) {}

	/**
	 * 投稿を削除します。
	 * @param user 投稿者
	 * @param note 投稿
	 */
	async delete(user: NoteWithdrawalUser, note: MiNote, quiet = false, deleter?: MiUser) {
		const deletedAt = new Date();

		if (note.replyId) {
			await this.notesRepository.decrement({ id: note.replyId }, 'repliesCount', 1);
		}

		await this.noteWithdrawalService.withdrawForDeletion(user, note, {
			deletedAt,
			quiet,
			beforeSearchIndexRemoval: () => {
				this.notesChart.update(note, false);
				if (this.meta.enableChartsForRemoteUser || (user.host == null)) {
					this.perUserNotesChart.update(user, note, false);
				}

				if (this.meta.enableStatsForFederatedInstances) {
					if (this.userEntityService.isRemoteUser(user)) {
						this.federatedInstanceService.fetchOrRegister(user.host).then(async i => {
							this.instancesRepository.decrement({ id: i.id }, 'notesCount', 1);
							if (this.meta.enableChartsForFederatedInstances) {
								this.instanceChart.updateNote(i.host, note, false);
							}
						});
					}
				}
			},
		});

		await this.notesRepository.delete({
			id: note.id,
			userId: user.id,
		});

		if (deleter && (note.userId !== deleter.id)) {
			const user = await this.usersRepository.findOneByOrFail({ id: note.userId });
			this.moderationLogService.log(deleter, 'deleteNote', {
				noteId: note.id,
				noteUserId: note.userId,
				noteUserUsername: user.username,
				noteUserHost: user.host,
				note: note,
			});
		}
	}

	/**
	 * 投稿をmake privateします。
	 * @param user 投稿者
	 * @param note 投稿
	 */
	async makePrivate(user: NoteWithdrawalUser, note: MiNote, quiet = false, deleter?: MiUser) {
		const deletedAt = new Date();
		const withdrew = await this.noteWithdrawalService.withdrawForMakePrivate(user, note, {
			deletedAt,
			quiet,
		});
		if (!withdrew) return;

		await this.notesRepository.update(note.id, {
			visibility: 'specified',
		});
		// if (deleter && (note.userId !== deleter.id)) {
		// 	const user = await this.usersRepository.findOneByOrFail({ id: note.userId });
		// 	this.moderationLogService.log(deleter, 'deleteNote', {
		// 		noteId: note.id,
		// 		noteUserId: note.userId,
		// 		noteUserUsername: user.username,
		// 		noteUserHost: user.host,
		// 		note: note,
		// 	});
		// }
	}
	async makePrivateMany(user: NoteWithdrawalUser, sinceDate: number, untilDate: number, countOnly = false) {
		const untilId = this.idService.gen(untilDate);
		const sinceId = this.idService.gen(sinceDate);
		const query = this.notesRepository.createQueryBuilder()
			.where('"userId" = :userId', { userId: user.id })
			.andWhere('NOT visibility = \'specified\'')
			.andWhere('id < :untilId', { untilId })
			.andWhere('id > :sinceId', { sinceId });
		if (countOnly) {
			return query.getCount();
		} else {
			if (await query.getCount() > 500) {
				throw new Error('too many notes');
			}
			const shouldMakePrivateNotes = await query.getMany();
			const chunkSize = 10;
			const chunkInterval = 60000; // 1 minutes

			for (let i = 0; i < shouldMakePrivateNotes.length; i += chunkSize) {
				const chunk = shouldMakePrivateNotes.slice(i, i + chunkSize);
				await Promise.all(chunk.map(note => this.makePrivate(user, note)));
				if (i + chunkSize < shouldMakePrivateNotes.length) {
					await new Promise(resolve => setTimeout(resolve, chunkInterval));
				}
			}
			return shouldMakePrivateNotes.length;
		}
	}
}
