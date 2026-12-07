/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { get as legacyIdbGet } from 'idb-keyval';
import { host } from '@@/js/config.js';
import { authAccountKey } from '@@/js/client-storage.js';
import type { ClientStorageAuthAccount } from '@@/js/client-storage.js';
import {
	getClientStorageMeta,
	putClientStorageMeta,
	replaceAuthBook,
} from '@/client-storage/db.js';

const AUTH_BOOK_MIGRATION_KEY = 'authBookMigration';

function readJson(key: string): unknown {
	const raw = window.localStorage.getItem(key);
	if (raw == null) return undefined;
	try {
		return JSON.parse(raw);
	} catch {
		return undefined;
	}
}

function extractLegacyPreferenceAccounts(): [string, { id: string; username: string }][] {
	const profile = readJson('preferences') as {
		preferences?: Record<string, [unknown, unknown, unknown][]>;
	} | undefined;

	const records = profile?.preferences?.accounts;
	if (!Array.isArray(records)) return [];

	for (const record of records) {
		const value = record[1];
		if (Array.isArray(value)) {
			return value.filter((entry): entry is [string, { id: string; username: string }] => {
				return Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1]?.id === 'string';
			});
		}
	}

	return [];
}

async function readLegacyPizzaxBase(): Promise<Record<string, unknown>> {
	try {
		const value = await legacyIdbGet('pizzax::base');
		if (value != null && typeof value === 'object') return value;
	} catch (err) {
		console.warn('Failed to read legacy pizzax base from indexedDB', err);
	}

	const fallback = readJson('idbfallback::pizzax::base');
	return fallback != null && typeof fallback === 'object' ? fallback as Record<string, unknown> : {};
}

function splitAccountKey(key: string): [string, string] | null {
	const index = key.lastIndexOf('/');
	if (index <= 0 || index === key.length - 1) return null;
	return [key.slice(0, index), key.slice(index + 1)];
}

async function migrateAuthBook(): Promise<void> {
	const migration = await getClientStorageMeta(AUTH_BOOK_MIGRATION_KEY);
	if ((migration?.value as { version?: number } | undefined)?.version === 1) return;

	const now = Date.now();
	const accounts = new Map<string, ClientStorageAuthAccount>();
	const legacyBase = await readLegacyPizzaxBase();
	const tokens = legacyBase.accountTokens != null && typeof legacyBase.accountTokens === 'object'
		? legacyBase.accountTokens as Record<string, string>
		: {};
	const infos = legacyBase.accountInfos != null && typeof legacyBase.accountInfos === 'object'
		? legacyBase.accountInfos as Record<string, unknown>
		: {};

	for (const [key, token] of Object.entries(tokens)) {
		const split = splitAccountKey(key);
		if (split == null || typeof token !== 'string') continue;
		const [accountHost, accountId] = split;
		const userCache = infos[key] as { username?: string } | undefined;
		accounts.set(key, {
			key,
			host: accountHost,
			accountId,
			username: userCache?.username ?? accountId,
			token,
			userCache,
			status: 'unknown',
			updatedAt: now,
		});
	}

	for (const [accountHost, user] of extractLegacyPreferenceAccounts()) {
		const key = authAccountKey(accountHost, user.id);
		const existing = accounts.get(key);
		accounts.set(key, {
			key,
			host: accountHost,
			accountId: user.id,
			username: user.username,
			token: existing?.token,
			userCache: existing?.userCache,
			status: existing?.status ?? 'unknown',
			updatedAt: now,
		});
	}

	const currentAccount = readJson('account') as { id?: string; username?: string; token?: string } | undefined;
	let currentAccountKey: string | null = null;
	if (typeof currentAccount?.id === 'string') {
		const key = authAccountKey(host, currentAccount.id);
		const existing = accounts.get(key);
		const userCache = { ...currentAccount };
		delete userCache.token;
		currentAccountKey = key;
		accounts.set(key, {
			key,
			host,
			accountId: currentAccount.id,
			username: currentAccount.username ?? existing?.username ?? currentAccount.id,
			token: currentAccount.token ?? existing?.token,
			userCache,
			status: 'active',
			updatedAt: now,
		});
	}

	await replaceAuthBook([...accounts.values()], currentAccountKey);
	await putClientStorageMeta(AUTH_BOOK_MIGRATION_KEY, {
		version: 1,
		migratedAt: now,
	});
}

export async function bootstrapClientStorage(): Promise<void> {
	if (!window.indexedDB) return;

	try {
		await migrateAuthBook();
	} catch (err) {
		// v1 storage remains authoritative during the transition. Boot must not be
		// blocked if the v2 mirror cannot be initialized.
		console.error('Failed to bootstrap client storage', err);
	}
}
