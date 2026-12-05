/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { randomUUID } from 'node:crypto';
import ms from 'ms';
import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MakePrivateInvalidRangeError, NoteMakePrivateService, TooManyMakePrivateTargetsError } from '@tempura/backend/core/NoteMakePrivateService.js';
import { QueueService } from '@/core/QueueService.js';
import { ApiError } from '@/server/api/error.js';

export const meta = {
	tags: ['notes'],

	requireCredential: true,
	requiredRolePolicy: 'canUseMakePrivate',

	kind: 'write:notes',

	limit: {
		duration: ms('1hour'),
		max: 10,
		minInterval: ms('10sec'),
	},

	errors: {
		invalidRange: {
			message: 'sinceDate must be before untilDate.',
			code: 'INVALID_RANGE',
			id: 'bd644a1c-5d7c-4e0d-8fb9-67942e28a78f',
		},
		tooManyNotes: {
			message: 'you can\'t make private > 500 notes',
			code: 'TOO_MANY_NOTES',
			id: 'c61acfd1-6efa-409e-a6d7-3424a3c8c150',
		},
		cooldown: {
			message: 'Bulk make-private can be started once per hour.',
			code: 'MAKE_PRIVATE_MANY_COOLDOWN',
			id: '1bb2f3ea-5b8b-403c-865b-d83e6320274e',
			httpStatusCode: 429,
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
		private queueService: QueueService,
	) {
		super(meta, paramDef, async (ps, me) => {
			let plan;
			try {
				plan = await this.noteMakePrivateService.createExecutionPlan(me, ps.sinceDate, ps.untilDate);
			} catch (err) {
				if (err instanceof MakePrivateInvalidRangeError) throw new ApiError(meta.errors.invalidRange);
				if (err instanceof TooManyMakePrivateTargetsError) throw new ApiError(meta.errors.tooManyNotes);
				throw err;
			}

			if (plan.count === 0) return;

			const cooldownToken = randomUUID();
			if (!await this.noteMakePrivateService.acquireCooldown(me.id, cooldownToken)) {
				throw new ApiError(meta.errors.cooldown);
			}

			try {
				await this.queueService.createMakePrivateManyJob(me, {
					sinceDate: ps.sinceDate,
					untilDate: ps.untilDate,
					targetNoteIds: plan.targetNoteIds,
					cooldownToken,
				});
			} catch (err) {
				await this.noteMakePrivateService.releaseCooldown(me.id, cooldownToken);
				throw err;
			}
		});
	}
}
