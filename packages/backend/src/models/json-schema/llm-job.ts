/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const packedLlmJobSchema = {
	type: 'object',
	properties: {
		id: {
			type: 'string',
			optional: false, nullable: false,
			format: 'id',
		},
		userId: {
			type: 'string',
			optional: false, nullable: false,
			format: 'id',
		},
		purpose: {
			type: 'string',
			optional: false, nullable: false,
		},
		status: {
			type: 'string',
			optional: false, nullable: false,
			enum: ['queued', 'running', 'succeeded', 'failed', 'canceled', 'expired'],
		},
		result: {
			type: 'object',
			optional: true, nullable: true,
			additionalProperties: true,
		},
		errorCode: {
			type: 'string',
			optional: true, nullable: true,
		},
		errorMessage: {
			type: 'string',
			optional: true, nullable: true,
		},
		upstreamOutcome: {
			type: 'string',
			optional: true, nullable: true,
			enum: ['notSent', 'sentOrUnknown', 'succeeded'],
		},
		model: {
			type: 'string',
			optional: true, nullable: true,
		},
		createdAt: {
			type: 'string',
			optional: false, nullable: false,
			format: 'date-time',
		},
		updatedAt: {
			type: 'string',
			optional: false, nullable: false,
			format: 'date-time',
		},
		startedAt: {
			type: 'string',
			optional: true, nullable: true,
			format: 'date-time',
		},
		finishedAt: {
			type: 'string',
			optional: true, nullable: true,
			format: 'date-time',
		},
		expiresAt: {
			type: 'string',
			optional: false, nullable: false,
			format: 'date-time',
		},
	},
} as const;
