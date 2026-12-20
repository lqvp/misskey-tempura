/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { Inject, Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { SearchService } from '@/core/SearchService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { RoleService } from '@/core/RoleService.js';
import { DI } from '@/di-symbols.js';
import type { MiMeta } from '@/models/_.js';
import { IdService } from '@/core/IdService.js';
import { TIMELINE_SCAN_BUDGET, scanIdOrderedWindow } from '@/misc/timeline-cursor.js';
import type { Packed } from '@/misc/json-schema.js';
import { ApiError } from '../../error.js';

export const meta = {
	tags: ['notes'],

	requireCredential: false,

	limit: {
		duration: ms('1min'),
		max: 30,
	},

	res: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'object',
			optional: false, nullable: false,
			ref: 'Note',
		},
	},

	errors: {
		unavailable: {
			message: 'Search of notes unavailable.',
			code: 'UNAVAILABLE',
			id: '0b44998d-77aa-4427-80d0-d2c9b8523011',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		query: { type: 'string', minLength: 0, default: '' },
		rangeStartAt: { type: 'integer', nullable: true },
		rangeEndAt: { type: 'integer', nullable: true },
		sinceId: { type: 'string', format: 'misskey:id' },
		untilId: { type: 'string', format: 'misskey:id' },
		sinceDate: { type: 'integer' },
		untilDate: { type: 'integer' },
		limit: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
		offset: { type: 'integer', default: 0 },
		host: {
			type: 'string',
			description: 'The local host is represented with `.`.',
		},
		userId: { type: 'string', format: 'misskey:id', nullable: true, default: null },
		channelId: { type: 'string', format: 'misskey:id', nullable: true, default: null },
		visibility: {
			type: 'string',
			enum: ['all', 'public', 'home', 'followers', 'specified'],
			default: 'all',
		},
		hasFiles: {
			type: 'string',
			enum: ['all', 'with', 'without'],
			default: 'all',
		},
		hasCw: {
			type: 'string',
			enum: ['all', 'with', 'without'],
			default: 'all',
		},
		hasReply: {
			type: 'string',
			enum: ['all', 'with', 'without'],
			default: 'all',
		},
		hasPoll: {
			type: 'string',
			enum: ['all', 'with', 'without'],
			default: 'all',
		},
		searchOperator: {
			type: 'string',
			enum: ['and', 'or'],
			default: 'and',
		},
		excludeWords: {
			type: 'array',
			items: { type: 'string' },
			default: [],
		},
		advancedSyntax: {
			type: 'boolean',
			default: false,
		},
	},
	required: [],
} as const;

// Keep balanced groups (including their operator prefix) together in advanced OR searches.
function splitGroupedTerms(query: string): string[] {
	const terms: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < query.length; i++) {
		if (query[i] === '(') depth++;
		if (query[i] === ')') {
			if (depth === 0) return query.split(/\s+/);
			depth--;
		}
		if (depth === 0 && /\s/.test(query[i])) {
			terms.push(query.slice(start, i));
			start = i + 1;
		}
	}
	if (depth !== 0) return query.split(/\s+/);
	terms.push(query.slice(start));
	return terms;
}

// TODO: ロジックをサービスに切り出す

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.meta)
		private serverSettings: MiMeta,

		private noteEntityService: NoteEntityService,
		private searchService: SearchService,
		private roleService: RoleService,
		private idService: IdService,
	) {
		super(meta, paramDef, async (ps, me) => {
			if (me == null && !this.serverSettings.allowAnonymousNoteSearch) return [];

			const untilId = ps.untilId ?? (ps.untilDate ? this.idService.gen(ps.untilDate!) : undefined);
			const sinceId = ps.sinceId ?? (ps.sinceDate ? this.idService.gen(ps.sinceDate!) : undefined);

			const policies = await this.roleService.getUserPolicies(me ? me.id : null);
			if (!policies.canSearchNotes) {
				throw new ApiError(meta.errors.unavailable);
			}

			// 検索クエリの構築
			let searchQuery = ps.query;

			// 複数の検索語がある場合 (全角スペースなどの空白類でも区切る)
			if (ps.query) {
				const rawTerms = ps.advancedSyntax && ps.searchOperator === 'or' ? splitGroupedTerms(ps.query) : ps.query.split(/\s+/);
				const terms = rawTerms.map((term: string) => {
					// URLエンコードされた文字列のみをデコード
					try {
						return decodeURIComponent(term).trim();
					} catch {
						// デコードに失敗した場合は元の文字列を使用
						return term.trim();
					}
				}).filter((term: string) => term !== '');
				if (terms.length > 0) {
					if (ps.searchOperator === 'and') {
						// AND検索: すべての語を含む
						searchQuery = terms.join(' ');
					} else {
						// OR検索: いずれかの語を含む
						searchQuery = terms.join(' OR ');
					}
				}
			}

			const searchOpts = {
				userId: ps.userId,
				channelId: ps.channelId,
				host: ps.host,
				visibility: ps.visibility,
				hasFiles: ps.hasFiles,
				hasCw: ps.hasCw,
				hasReply: ps.hasReply,
				hasPoll: ps.hasPoll,
				searchOperator: ps.searchOperator,
				excludeWords: ps.excludeWords,
				rangeStartAt: ps.rangeStartAt,
				rangeEndAt: ps.rangeEndAt,
				advancedSyntax: ps.advancedSyntax,
			};
			const batchSize = Math.min(100, Math.max(ps.limit * 2, 20));

			if (this.searchService.usesMeilisearch()) {
				const scanCursor = { offset: 0 };
				const items: Packed<'Note'>[] = [];
				const seenNoteIds = new Set<Packed<'Note'>['id']>();

				while (items.length < ps.limit) {
					const notes = await this.searchService.searchNote(searchQuery, me, searchOpts, {
						untilId,
						sinceId,
						limit: batchSize,
						scanCursor,
					});
					if (notes.length === 0) break;

					const packedNotes = await this.noteEntityService.packMany(notes, me);
					for (const note of packedNotes) {
						if (items.length >= ps.limit) break;
						if (note.isHidden !== true && !seenNoteIds.has(note.id)) {
							seenNoteIds.add(note.id);
							items.push(note);
						}
					}

					if (notes.length < batchSize) break;
				}

				return items;
			}

			const scan = await scanIdOrderedWindow({
				ascending: sinceId != null && untilId == null,
				sinceId,
				untilId,
				targetCount: ps.limit,
				batchSize,
				scanLimit: TIMELINE_SCAN_BUDGET,
				fetchBatch: window => this.searchService.searchNote(searchQuery, me, searchOpts, {
					untilId: window.untilId,
					sinceId: window.sinceId,
					limit: window.limit,
				}),
				getId: note => note.id,
				selectBatch: async batch => {
					const packedNotes = await this.noteEntityService.packMany(batch, me);
					return packedNotes.filter(note => note.isHidden !== true);
				},
			});

			return scan.items;
		});
	}
}
