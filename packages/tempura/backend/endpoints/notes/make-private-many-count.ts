/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MakePrivateInvalidRangeError, NoteMakePrivateService } from '@tempura/backend/core/NoteMakePrivateService.js';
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
			id: 'cdcfa2f2-c77b-4ff5-8c8c-f37bf782dedf',
		},
	},

	res: {
		type: 'number',
		optional: false, nullable: false,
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
	) {
		super(meta, paramDef, async (ps, me) => {
			try {
				return await this.noteMakePrivateService.countTargets(me, ps.sinceDate, ps.untilDate);
			} catch (err) {
				if (err instanceof MakePrivateInvalidRangeError) throw new ApiError(meta.errors.invalidRange);
				throw err;
			}
		});
	}
}
