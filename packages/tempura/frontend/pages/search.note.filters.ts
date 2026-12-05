/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';

export type NoteSearchVisibility = 'all' | 'public' | 'home' | 'followers' | 'specified';
export type NoteSearchTriState = 'all' | 'with' | 'without';
export type NoteSearchOperator = 'and' | 'or';
export type NoteSearchScope = 'all' | 'local' | 'server' | 'user';

export type NoteSearchUser = {
	id: string;
	username?: string;
	host?: string | null;
};

/**
 * Canonical note-search filter state.
 * Datetime values are Unix milliseconds; UI inputs and public URLs convert at the boundary.
 */
export type NoteSearchFilterState = {
	query: string;
	scope: NoteSearchScope;
	hostInput: string;
	user: NoteSearchUser | null;
	visibility: NoteSearchVisibility;
	hasFiles: NoteSearchTriState;
	hasCw: NoteSearchTriState;
	hasReply: NoteSearchTriState;
	hasPoll: NoteSearchTriState;
	searchOperator: NoteSearchOperator;
	excludeWords: string;
	rangeStartAt: number | null;
	rangeEndAt: number | null;
	advancedSyntax: boolean;
};

export type NoteSearchScalarFilterKey = keyof Omit<NoteSearchFilterState, 'scope' | 'hostInput' | 'user'>;
export type NoteSearchScalarFilterState = Pick<NoteSearchFilterState, NoteSearchScalarFilterKey>;

export type NoteSearchQueryParams = {
	query?: string;
	userId?: string;
	username?: string;
	host?: string | null;
	visibility?: string;
	hasFiles?: string;
	hasCw?: string;
	hasReply?: string;
	hasPoll?: string;
	searchOperator?: string;
	excludeWords?: string;
	rangeStartAt?: string;
	rangeEndAt?: string;
	advancedSyntax?: string;
};

export type ParsedNoteSearchQuery = {
	filters: Omit<NoteSearchFilterState, 'user'>;
	requestedUser: {
		userId?: string;
		username?: string;
	};
};

export type NoteSearchTargetContext = {
	federation: string;
	localHost: string;
};

export type NoteSearchTarget = {
	readonly query: string;
	readonly host?: string;
	readonly userId?: string;
	readonly rangeStartAt: number | null;
	readonly rangeEndAt: number | null;
};

export type NoteSearchApiParams = Misskey.Endpoints['notes/search']['req'];

type NoteSearchFieldSchema<K extends NoteSearchScalarFilterKey, TApi = NoteSearchScalarFilterState[K]> = {
	key: K;
	urlParam: string;
	defaultValue: NoteSearchScalarFilterState[K];
	parseQuery: (value: string | undefined) => NoteSearchScalarFilterState[K];
	includeInUrl: (value: NoteSearchScalarFilterState[K]) => boolean;
	serializeUrl: (value: NoteSearchScalarFilterState[K]) => string;
	includeInApi: (value: NoteSearchScalarFilterState[K]) => boolean;
	serializeApi: (value: NoteSearchScalarFilterState[K]) => TApi;
};

function parseTimestamp(value: string | undefined): number | null {
	if (!value) return null;
	// Keep radix auto-detection for compatibility with existing shared URLs.
	const parsedTimestamp = parseInt(value);
	if (Number.isNaN(parsedTimestamp)) return null;
	const date = new Date(parsedTimestamp);
	if (Number.isNaN(date.getTime())) return null;
	return parsedTimestamp;
}

// Unknown legacy enum strings are intentionally preserved at runtime. The radio inputs
// constrain newly edited values, while old shared URLs keep their previous behavior.
function parseCompatibleEnum<T extends string>(value: string | undefined, defaultValue: T): T {
	return (value ?? defaultValue) as T;
}

// Scalar filter fields share one schema. Its object order is the established clipboard URL
// parameter order; scope, host, and user are composite values inserted after `query`.
export const noteSearchFilterSchema: {
	query: NoteSearchFieldSchema<'query'>;
	visibility: NoteSearchFieldSchema<'visibility'>;
	hasFiles: NoteSearchFieldSchema<'hasFiles'>;
	hasCw: NoteSearchFieldSchema<'hasCw'>;
	hasReply: NoteSearchFieldSchema<'hasReply'>;
	hasPoll: NoteSearchFieldSchema<'hasPoll'>;
	searchOperator: NoteSearchFieldSchema<'searchOperator'>;
	advancedSyntax: NoteSearchFieldSchema<'advancedSyntax'>;
	excludeWords: NoteSearchFieldSchema<'excludeWords', string[]>;
	rangeStartAt: NoteSearchFieldSchema<'rangeStartAt', number>;
	rangeEndAt: NoteSearchFieldSchema<'rangeEndAt', number>;
} = {
	query: {
		key: 'query',
		urlParam: 'q',
		defaultValue: '',
		parseQuery: value => value ?? '',
		includeInUrl: value => value !== '',
		serializeUrl: value => value,
		includeInApi: value => value.trim() !== '',
		serializeApi: value => value.trim(),
	},
	visibility: {
		key: 'visibility',
		urlParam: 'visibility',
		defaultValue: 'all',
		parseQuery: value => parseCompatibleEnum(value, 'all'),
		includeInUrl: value => value !== 'all',
		serializeUrl: value => value,
		includeInApi: () => true,
		serializeApi: value => value,
	},
	hasFiles: {
		key: 'hasFiles',
		urlParam: 'hasFiles',
		defaultValue: 'all',
		parseQuery: value => parseCompatibleEnum(value, 'all'),
		includeInUrl: value => value !== 'all',
		serializeUrl: value => value,
		includeInApi: () => true,
		serializeApi: value => value,
	},
	hasCw: {
		key: 'hasCw',
		urlParam: 'hasCw',
		defaultValue: 'all',
		parseQuery: value => parseCompatibleEnum(value, 'all'),
		includeInUrl: value => value !== 'all',
		serializeUrl: value => value,
		includeInApi: () => true,
		serializeApi: value => value,
	},
	hasReply: {
		key: 'hasReply',
		urlParam: 'hasReply',
		defaultValue: 'all',
		parseQuery: value => parseCompatibleEnum(value, 'all'),
		includeInUrl: value => value !== 'all',
		serializeUrl: value => value,
		includeInApi: () => true,
		serializeApi: value => value,
	},
	hasPoll: {
		key: 'hasPoll',
		urlParam: 'hasPoll',
		defaultValue: 'all',
		parseQuery: value => parseCompatibleEnum(value, 'all'),
		includeInUrl: value => value !== 'all',
		serializeUrl: value => value,
		includeInApi: () => true,
		serializeApi: value => value,
	},
	searchOperator: {
		key: 'searchOperator',
		urlParam: 'searchOperator',
		defaultValue: 'and',
		parseQuery: value => parseCompatibleEnum(value, 'and'),
		// Keep accepting only the two established values; malformed legacy values were omitted.
		includeInUrl: value => value === 'and' || value === 'or',
		serializeUrl: value => value,
		includeInApi: value => value === 'and' || value === 'or',
		serializeApi: value => value,
	},
	advancedSyntax: {
		key: 'advancedSyntax',
		urlParam: 'advancedSyntax',
		defaultValue: false,
		parseQuery: value => value === 'true',
		includeInUrl: value => value,
		serializeUrl: () => 'true',
		includeInApi: value => value,
		serializeApi: value => value,
	},
	excludeWords: {
		key: 'excludeWords',
		urlParam: 'excludeWords',
		defaultValue: '',
		parseQuery: value => value ?? '',
		includeInUrl: value => value.trim() !== '',
		serializeUrl: value => value,
		includeInApi: value => value.trim() !== '',
		serializeApi: value => value.split(/[,\s]+/).filter(word => word !== ''),
	},
	rangeStartAt: {
		key: 'rangeStartAt',
		urlParam: 'rangeStartAt',
		defaultValue: null,
		parseQuery: parseTimestamp,
		includeInUrl: value => value != null,
		serializeUrl: value => String(value),
		includeInApi: value => value != null,
		serializeApi: value => value as number,
	},
	rangeEndAt: {
		key: 'rangeEndAt',
		urlParam: 'rangeEndAt',
		defaultValue: null,
		parseQuery: parseTimestamp,
		includeInUrl: value => value != null,
		serializeUrl: value => String(value),
		includeInApi: value => value != null,
		serializeApi: value => value as number,
	},
};

type RuntimeNoteSearchFieldSchema = {
	key: NoteSearchScalarFilterKey;
	urlParam: string;
	parseQuery: (value: string | undefined) => unknown;
	includeInUrl: (value: unknown) => boolean;
	serializeUrl: (value: unknown) => string;
	includeInApi: (value: unknown) => boolean;
	serializeApi: (value: unknown) => unknown;
};

// The schema entries are typed at their definitions. Object.values needs one erased
// runtime view because TypeScript cannot represent the heterogeneous entry tuple here.
const runtimeNoteSearchFilterSchema = Object.values(noteSearchFilterSchema) as unknown as RuntimeNoteSearchFieldSchema[];

function appendUrlParam(params: URLSearchParams, schema: RuntimeNoteSearchFieldSchema, value: unknown): void {
	if (schema.includeInUrl(value)) {
		params.set(schema.urlParam, schema.serializeUrl(value));
	}
}

export function noteSearchTimestampToDatetimeLocal(timestamp: number): string | null {
	const date = new Date(timestamp);
	if (Number.isNaN(date.getTime())) return null;
	const pad = (value: number) => String(value).padStart(2, '0');
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function noteSearchDatetimeLocalToTimestamp(value: string | null): number | null {
	return value ? new Date(value).getTime() : null;
}

export function parseNoteSearchQuery(query: NoteSearchQueryParams, options: {
	noteSearchableScope: string;
}): ParsedNoteSearchQuery {
	const host = query.host ?? '';
	const hostInput = host === 'local' ? '' : host;
	let scope: NoteSearchScope;

	if (options.noteSearchableScope === 'local') {
		scope = 'local';
	} else if (host === 'local') {
		scope = 'local';
	} else if (hostInput) {
		scope = 'server';
	} else {
		scope = 'all';
	}

	const scalarFilters = Object.fromEntries(
		runtimeNoteSearchFilterSchema.map(schema => [schema.key, schema.parseQuery(query[schema.key])]),
	) as NoteSearchScalarFilterState;

	return {
		filters: {
			...scalarFilters,
			scope,
			hostInput,
		},
		requestedUser: {
			userId: query.userId,
			username: query.username,
		},
	};
}

export function fixNoteSearchHostIfLocal(target: string | null | undefined, localHost: string): string {
	if (!target || target === localHost) return '.';
	return target;
}

function normalizeServerHost(hostInput: string): string | null {
	let trimmedHost = hostInput.trim();
	if (!trimmedHost) return null;
	if (trimmedHost.startsWith('https://') || trimmedHost.startsWith('http://')) {
		try {
			trimmedHost = new URL(trimmedHost).host;
		} catch {
			// Keep the trimmed input when URL parsing fails, matching the previous behavior.
		}
	}
	return trimmedHost;
}

export function resolveNoteSearchTarget(state: NoteSearchFilterState, context: NoteSearchTargetContext): NoteSearchTarget | null {
	const query = state.query.trim();
	const range = {
		rangeStartAt: state.rangeStartAt,
		rangeEndAt: state.rangeEndAt,
	};

	if (state.scope === 'user') {
		if (state.user == null) return null;
		return {
			query,
			host: fixNoteSearchHostIfLocal(state.user.host, context.localHost),
			userId: state.user.id,
			...range,
		};
	}

	if (context.federation !== 'none' && state.scope === 'server') {
		const host = normalizeServerHost(state.hostInput);
		if (!host) return null;
		return {
			query,
			host: fixNoteSearchHostIfLocal(host, context.localHost),
			...range,
		};
	}

	if (context.federation === 'none' || state.scope === 'local') {
		return {
			query,
			host: '.',
			...range,
		};
	}

	return {
		query,
		...range,
	};
}

function appendUserAndScopeUrlParams(params: URLSearchParams, state: NoteSearchFilterState): void {
	if (state.user) {
		params.set('userId', state.user.id);
		if (state.user.username) {
			params.set('username', state.user.username);
		}
		if (state.user.host) {
			params.set('userHost', state.user.host);
		}
	}

	if (state.scope === 'local') {
		params.set('host', 'local');
	} else if (state.scope === 'server' && state.hostInput) {
		params.set('host', state.hostInput);
	}
}

export function serializeNoteSearchUrl(state: NoteSearchFilterState, baseUrl: string): string {
	const params = new URLSearchParams();

	for (const schema of runtimeNoteSearchFilterSchema) {
		appendUrlParam(params, schema, state[schema.key]);
		if (schema.key === 'query') {
			appendUserAndScopeUrlParams(params, state);
		}
	}

	const url = new URL(baseUrl);
	url.search = params.toString();
	return url.toString();
}

export function serializeNoteSearchApiParams(state: NoteSearchFilterState, context: NoteSearchTargetContext): NoteSearchApiParams {
	const serializedFields: Record<string, unknown> = {};

	for (const schema of runtimeNoteSearchFilterSchema) {
		const value = state[schema.key];
		if (schema.includeInApi(value)) {
			serializedFields[schema.key] = schema.serializeApi(value);
		}
	}

	const params = serializedFields as NoteSearchApiParams;
	const target = resolveNoteSearchTarget(state, context);
	if (target) {
		if (target.host) {
			params.host = target.host;
		}
		if (target.userId) {
			params.userId = target.userId;
		}
	} else if (state.user !== null) {
		params.userId = state.user.id;

		if (state.user.host) {
			params.host = fixNoteSearchHostIfLocal(state.user.host, context.localHost);
		}
	}

	return params;
}

export function hasValidNoteSearchFilters(state: NoteSearchFilterState): boolean {
	return state.visibility !== 'all' ||
		state.hasFiles !== 'all' ||
		state.hasCw !== 'all' ||
		state.hasReply !== 'all' ||
		state.hasPoll !== 'all' ||
		state.query.trim() !== '' ||
		state.excludeWords.trim() !== '' ||
		state.user !== null;
}
