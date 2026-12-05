/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MakePrivateInvalidRangeError, NoteMakePrivateService } from '@tempura/backend/core/NoteMakePrivateService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { ApiError } from '@/server/api/error.js';

export const meta = {
	tags: ['notes'],

	requireCredential: true,
	requiredRolePolicy: 'canUseMakePrivate',

	kind: 'write:notes',

	limit: {
		duration: ms('1hour'),
		max: 300,
		minInterval: ms('1sec'),
	},

	errors: {
		invalidRange: {
			message: 'sinceDate must be before untilDate.',
			code: 'INVALID_RANGE',
			id: '52746f85-6154-4552-9439-0b89418ed7a7',
		},
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			count: {
				type: 'number',
				optional: false, nullable: false,
			},
			newest: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'object',
					optional: false, nullable: false,
					ref: 'Note',
				},
			},
			oldest: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'object',
					optional: false, nullable: false,
					ref: 'Note',
				},
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		untilDate: { type: 'integer' },
		sinceDate: { type: 'integer' },
	},
	required: ['untilDate', 'sinceDate'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private noteMakePrivateService: NoteMakePrivateService,
		private noteEntityService: NoteEntityService,
	) {
		super(meta, paramDef, async (ps, me) => {
			try {
				const [count, newestNotes, oldestNotes] = await Promise.all([
					this.noteMakePrivateService.countTargets(me, ps.sinceDate, ps.untilDate),
					this.noteMakePrivateService.listTargets(me, ps.sinceDate, ps.untilDate, 'DESC', 5),
					this.noteMakePrivateService.listTargets(me, ps.sinceDate, ps.untilDate, 'ASC', 5),
				]);

				return {
					count,
					newest: await this.noteEntityService.packMany(newestNotes, me),
					oldest: await this.noteEntityService.packMany(oldestNotes, me),
				};
			} catch (err) {
				if (err instanceof MakePrivateInvalidRangeError) throw new ApiError(meta.errors.invalidRange);
				throw err;
			}
		});
	}
}
