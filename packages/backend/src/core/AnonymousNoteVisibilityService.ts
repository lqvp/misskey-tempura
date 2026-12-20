/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { In } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { MiMeta, UserProfilesRepository } from '@/models/_.js';
import type { MiNote } from '@/models/Note.js';
import type { MiUser } from '@/models/User.js';
import { bindThis } from '@/decorators.js';
import { IdService } from '@/core/IdService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { isNoteVisibleToAnonymousVisitor } from '@/misc/visitor-note-visibility.js';
import { TIMELINE_SCAN_BUDGET, scanIdOrderedWindow, type TimelineScanBatchWindow } from '@/misc/timeline-cursor.js';
import type { Packed } from '@/misc/json-schema.js';

type ScanOptions = {
	sinceId?: string | null;
	untilId?: string | null;
	limit: number;
	me?: { id: MiUser['id'] } | null;
	fetchBatch: (window: TimelineScanBatchWindow) => Promise<MiNote[]>;
};

@Injectable()
export class AnonymousNoteVisibilityService {
	constructor(
		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		@Inject(DI.meta)
		private meta: MiMeta,

		private idService: IdService,
		private noteEntityService: NoteEntityService,
	) {
	}

	/**
	 * 匿名向けに見えないノートだけを DB の最新プロフィールで除外する。
	 * 入力の note.user は取得済みである必要がある (ない候補は漏らさないため落とす)。
	 */
	@bindThis
	public async filterVisibleNotes<T extends MiNote>(notes: T[]): Promise<T[]> {
		if (notes.length === 0) return notes;
		if (this.meta.ugcVisibilityForVisitor === 'none') return [];

		const authorIds = [...new Set(notes.map(note => note.userId))];
		const profiles = await this.userProfilesRepository.findBy({ userId: In(authorIds) });
		const profilesByUserId = new Map(profiles.map(profile => [profile.userId, profile]));

		return notes.filter(note => {
			if (note.user == null) return false;
			return isNoteVisibleToAnonymousVisitor({
				note: {
					visibility: note.visibility,
					localOnly: note.localOnly,
					createdAt: this.idService.parse(note.id).date,
				},
				author: note.user,
				profile: profilesByUserId.get(note.userId) ?? null,
				ugcVisibilityForVisitor: this.meta.ugcVisibilityForVisitor,
			});
		});
	}

	/**
	 * pack後に匿名非表示へなる候補で limit が埋まらないよう、カーソルを進めながら MiNote を集める。
	 * 空配列を履歴終端と解釈する呼び出し側があるため、scanLimit 後も0件なら走査を継続する。
	 */
	@bindThis
	public async scanVisibleNotes(options: ScanOptions): Promise<MiNote[]> {
		if (options.me != null) {
			return await options.fetchBatch({
				sinceId: options.sinceId ?? undefined,
				untilId: options.untilId ?? undefined,
				limit: options.limit,
			});
		}

		const scan = await scanIdOrderedWindow({
			ascending: options.sinceId != null && options.untilId == null,
			sinceId: options.sinceId ?? undefined,
			untilId: options.untilId ?? undefined,
			targetCount: options.limit,
			batchSize: Math.min(100, Math.max(options.limit * 2, 20)),
			scanLimit: TIMELINE_SCAN_BUDGET,
			continueWhenEmptyAfterScanLimit: true,
			fetchBatch: options.fetchBatch,
			getId: note => note.id,
			selectBatch: batch => this.filterVisibleNotes(batch),
		});
		return scan.items;
	}

	/** scanVisibleNotes と同じ走査を行い、表示対象だけを一度だけ pack する。 */
	@bindThis
	public async scanAndPackVisibleNotes(options: ScanOptions): Promise<Packed<'Note'>[]> {
		if (options.me != null) {
			const notes = await options.fetchBatch({
				sinceId: options.sinceId ?? undefined,
				untilId: options.untilId ?? undefined,
				limit: options.limit,
			});
			return await this.noteEntityService.packMany(notes, options.me);
		}

		const scan = await scanIdOrderedWindow({
			ascending: options.sinceId != null && options.untilId == null,
			sinceId: options.sinceId ?? undefined,
			untilId: options.untilId ?? undefined,
			targetCount: options.limit,
			batchSize: Math.min(100, Math.max(options.limit * 2, 20)),
			scanLimit: TIMELINE_SCAN_BUDGET,
			continueWhenEmptyAfterScanLimit: true,
			fetchBatch: options.fetchBatch,
			getId: note => note.id,
			selectBatch: async batch => await this.noteEntityService.packMany(await this.filterVisibleNotes(batch), null),
		});
		return scan.items;
	}
}
