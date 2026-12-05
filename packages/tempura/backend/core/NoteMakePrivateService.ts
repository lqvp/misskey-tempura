/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Redis from 'ioredis';
import { In } from 'typeorm';
import type { SelectQueryBuilder } from 'typeorm';
import { Inject, Injectable } from '@nestjs/common';
import type { MiNote } from '@/models/Note.js';
import type { NotesRepository } from '@/models/_.js';
import { DI } from '@/di-symbols.js';
import { IdService } from '@/core/IdService.js';
import { NoteWithdrawalService, type NoteWithdrawalUser } from '@tempura/backend/core/NoteWithdrawalService.js';
import { bindThis } from '@/decorators.js';

export const MAKE_PRIVATE_MANY_MAX_TARGETS = 500;
export const MAKE_PRIVATE_MANY_CHUNK_SIZE = 10;
export const MAKE_PRIVATE_MANY_CHUNK_INTERVAL_MS = 60000;
export const MAKE_PRIVATE_MANY_COOLDOWN_MS = 60 * 60 * 1000;

export class MakePrivateInvalidRangeError extends Error {
	constructor() {
		super('invalid make-private range');
	}
}

export class TooManyMakePrivateTargetsError extends Error {
	constructor() {
		super('too many notes');
	}
}

export type MakePrivateManyExecutionPlan = {
	count: number;
	targetNoteIds: string[];
};

export type MakePrivateManyExecutionResult = {
	total: number;
	succeeded: number;
	skipped: number;
	failed: string[];
};

@Injectable()
export class NoteMakePrivateService {
	constructor(
		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,

		@Inject(DI.redis)
		private redis: Redis.Redis,

		private idService: IdService,
		private noteWithdrawalService: NoteWithdrawalService,
	) {}

	private validateRange(sinceDate: number, untilDate: number): void {
		if (!Number.isSafeInteger(sinceDate) || !Number.isSafeInteger(untilDate) || sinceDate < 0 || untilDate < 0 || sinceDate >= untilDate) {
			throw new MakePrivateInvalidRangeError();
		}
	}

	private createTargetQuery(user: NoteWithdrawalUser, sinceDate: number, untilDate: number): SelectQueryBuilder<MiNote> {
		this.validateRange(sinceDate, untilDate);

		return this.notesRepository.createQueryBuilder('note')
			.where('note.userId = :userId', { userId: user.id })
			.andWhere('note.visibility != :specifiedVisibility', { specifiedVisibility: 'specified' })
			.andWhere('note.id < :untilId', { untilId: this.idService.gen(untilDate) })
			.andWhere('note.id > :sinceId', { sinceId: this.idService.genMinimum(sinceDate) });
	}

	@bindThis
	public async countTargets(user: NoteWithdrawalUser, sinceDate: number, untilDate: number): Promise<number> {
		this.validateRange(sinceDate, untilDate);
		if (sinceDate >= Date.now()) return 0;
		return await this.createTargetQuery(user, sinceDate, untilDate).getCount();
	}

	@bindThis
	public async listTargets(user: NoteWithdrawalUser, sinceDate: number, untilDate: number, order: 'ASC' | 'DESC', limit: number): Promise<MiNote[]> {
		this.validateRange(sinceDate, untilDate);
		if (sinceDate >= Date.now()) return [];
		return await this.createTargetQuery(user, sinceDate, untilDate)
			.orderBy('note.id', order)
			.take(limit)
			.getMany();
	}

	@bindThis
	public async createExecutionPlan(user: NoteWithdrawalUser, sinceDate: number, untilDate: number): Promise<MakePrivateManyExecutionPlan> {
		this.validateRange(sinceDate, untilDate);
		if (sinceDate >= Date.now()) {
			return { count: 0, targetNoteIds: [] };
		}

		const notes = await this.createTargetQuery(user, sinceDate, untilDate)
			.select('note.id')
			.orderBy('note.id', 'ASC')
			.take(MAKE_PRIVATE_MANY_MAX_TARGETS + 1)
			.getMany();

		if (notes.length > MAKE_PRIVATE_MANY_MAX_TARGETS) {
			throw new TooManyMakePrivateTargetsError();
		}

		return {
			count: notes.length,
			targetNoteIds: notes.map(note => note.id),
		};
	}

	@bindThis
	public async makePrivate(user: NoteWithdrawalUser, note: MiNote, quiet = false): Promise<boolean> {
		const withdrew = await this.noteWithdrawalService.withdrawForMakePrivate(user, note, {
			deletedAt: new Date(),
			quiet,
		});
		if (!withdrew) return false;

		await this.notesRepository.update(note.id, {
			visibility: 'specified',
		});
		return true;
	}

	@bindThis
	public async executeMany(user: NoteWithdrawalUser, targetNoteIds: string[]): Promise<MakePrivateManyExecutionResult> {
		const uniqueTargetNoteIds = [...new Set(targetNoteIds)];
		const result: MakePrivateManyExecutionResult = {
			total: uniqueTargetNoteIds.length,
			succeeded: 0,
			skipped: 0,
			failed: [],
		};
		if (uniqueTargetNoteIds.length === 0) return result;

		const notes = await this.notesRepository.findBy({
			id: In(uniqueTargetNoteIds),
			userId: user.id,
		});
		const notesById = new Map(notes.map(note => [note.id, note]));
		const executableTargetNoteIds = uniqueTargetNoteIds.filter(noteId => {
			const note = notesById.get(noteId);
			return note != null && note.visibility !== 'specified';
		});
		result.skipped = uniqueTargetNoteIds.length - executableTargetNoteIds.length;

		for (let i = 0; i < executableTargetNoteIds.length; i += MAKE_PRIVATE_MANY_CHUNK_SIZE) {
			const chunk = executableTargetNoteIds.slice(i, i + MAKE_PRIVATE_MANY_CHUNK_SIZE);
			const outcomes = await Promise.allSettled(chunk.map(async noteId => {
				const note = notesById.get(noteId);
				if (note == null) return 'skipped' as const;
				return await this.makePrivate(user, note) ? 'succeeded' as const : 'skipped' as const;
			}));

			for (const [index, outcome] of outcomes.entries()) {
				if (outcome.status === 'fulfilled') {
					if (outcome.value === 'succeeded') {
						result.succeeded++;
					} else {
						result.skipped++;
					}
				} else {
					result.failed.push(chunk[index]);
				}
			}

			if (i + MAKE_PRIVATE_MANY_CHUNK_SIZE < executableTargetNoteIds.length) {
				await new Promise(resolve => setTimeout(resolve, MAKE_PRIVATE_MANY_CHUNK_INTERVAL_MS));
			}
		}

		return result;
	}

	private getCooldownKey(userId: string): string {
		return `make-private-many:cooldown:${userId}`;
	}

	@bindThis
	public async acquireCooldown(userId: string, token: string): Promise<boolean> {
		return await this.redis.set(this.getCooldownKey(userId), token, 'PX', MAKE_PRIVATE_MANY_COOLDOWN_MS, 'NX') === 'OK';
	}

	@bindThis
	public async releaseCooldown(userId: string, token: string): Promise<void> {
		await this.redis.eval(
			'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) end return 0',
			1,
			this.getCooldownKey(userId),
			token,
		);
	}
}
