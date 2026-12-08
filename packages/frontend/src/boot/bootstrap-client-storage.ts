/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { get as legacyIdbGet } from 'idb-keyval';
import { host } from '@@/js/config.js';
import {
	authAccountKey,
	CLIENT_STORAGE_AUTH_BOOT_RECOVERY_KEY,
	CLIENT_STORAGE_AUTH_DELETED_ACCOUNTS_KEY,
	CLIENT_STORAGE_AUTH_MIGRATION_LOCK,
} from '@@/js/client-storage.js';
import type { ClientStorageAuthAccount } from '@@/js/client-storage.js';
import { hydratePreferenceWorkspace } from '@/client-storage/preferences.js';
import {
	getAllAuthAccounts,
	getAuthAccountsSnapshot,
	getCurrentAuthAccountKey,
	getCurrentAuthAccountSnapshot,
	getClientStorageMeta,
	hydrateAuthBook,
	putClientStorageMeta,
	putAuthAccount,
	setCurrentAuthAccountKey,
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

async function readLegacyPizzaxBase(): Promise<Record<string, unknown> | null> {
	let readFailed = false;
	try {
		const value = await legacyIdbGet('pizzax::base');
		if (value != null && typeof value === 'object') return value;
	} catch (err) {
		readFailed = true;
		console.warn('Failed to read legacy pizzax base from indexedDB', err);
	}

	const fallback = readJson('idbfallback::pizzax::base');
	if (fallback != null && typeof fallback === 'object') return fallback as Record<string, unknown>;
	return readFailed ? null : {};
}

function splitAccountKey(key: string): [string, string] | null {
	const index = key.lastIndexOf('/');
	if (index <= 0 || index === key.length - 1) return null;
	return [key.slice(0, index), key.slice(index + 1)];
}

async function migrateAuthBook(): Promise<boolean> {
	const now = Date.now();
	const [existingAccounts, existingCurrentAccountKey, migration, deletedAccounts] = await Promise.all([
		getAllAuthAccounts(),
		getCurrentAuthAccountKey(),
		getClientStorageMeta(AUTH_BOOK_MIGRATION_KEY),
		getClientStorageMeta(CLIENT_STORAGE_AUTH_DELETED_ACCOUNTS_KEY),
	]);
	const alreadyMigrated = (migration?.value as { version?: number } | undefined)?.version === 1;
	const deletedAccountKeys = new Set(
		Array.isArray((deletedAccounts?.value as { keys?: unknown } | undefined)?.keys)
			? (deletedAccounts?.value as { keys: unknown[] }).keys.filter((value): value is string => typeof value === 'string')
			: [],
	);
	const accounts = new Map<string, ClientStorageAuthAccount>(existingAccounts.map(account => [account.key, account]));
	const pendingWrites = new Map<string, ClientStorageAuthAccount>();
	let tokens = {} as Record<string, string>;
	let infos = {} as Record<string, unknown>;
	if (!alreadyMigrated) {
		const legacyBase = await readLegacyPizzaxBase();
		if (legacyBase == null) {
			console.warn('Skipped AuthBook migration because legacy account storage could not be read');
			return false;
		}
		tokens = legacyBase.accountTokens != null && typeof legacyBase.accountTokens === 'object'
			? legacyBase.accountTokens as Record<string, string>
			: {};
		infos = legacyBase.accountInfos != null && typeof legacyBase.accountInfos === 'object'
			? legacyBase.accountInfos as Record<string, unknown>
			: {};
	}

	function mergeLegacyAccount(key: string, source: {
		host: string;
		accountId: string;
		username: string;
		token?: string;
		userCache?: unknown;
		order?: number;
		status?: ClientStorageAuthAccount['status'];
	}): void {
		const existing = accounts.get(key);
		if (existing == null && deletedAccountKeys.has(key)) return;
		if (existing == null) {
			const account: ClientStorageAuthAccount = {
				key,
				host: source.host,
				accountId: source.accountId,
				username: source.username,
				token: source.token,
				userCache: source.userCache,
				status: source.status ?? 'unknown',
				updatedAt: now,
				order: source.order,
			};
			accounts.set(key, account);
			pendingWrites.set(key, account);
			return;
		}

		const next = { ...existing };
		let changed = false;
		if (next.status !== 'invalid' && next.token == null && source.token != null) {
			next.token = source.token;
			changed = true;
		}
		if (next.userCache == null && source.userCache != null) {
			next.userCache = source.userCache;
			changed = true;
		}
		if ((next.username === '' || next.username === next.accountId) && source.username !== '') {
			next.username = source.username;
			changed = true;
		}
		if (next.order == null && source.order != null) {
			next.order = source.order;
			changed = true;
		}
		if (next.status !== 'invalid' && source.status != null && next.status !== source.status) {
			next.status = source.status;
			changed = true;
		}
		if (!changed) return;

		next.updatedAt = now;
		accounts.set(key, next);
		pendingWrites.set(key, next);
	}

	if (!alreadyMigrated) {
		let legacyOrder = 0;
		for (const [key, token] of Object.entries(tokens)) {
			const split = splitAccountKey(key);
			if (split == null || typeof token !== 'string') continue;
			const [accountHost, accountId] = split;
			const userCache = infos[key] as { username?: string } | undefined;
			mergeLegacyAccount(key, {
				host: accountHost,
				accountId,
				username: userCache?.username ?? accountId,
				token,
				userCache,
				order: legacyOrder++,
			});
		}

		for (const [index, [accountHost, user]] of extractLegacyPreferenceAccounts().entries()) {
			mergeLegacyAccount(authAccountKey(accountHost, user.id), {
				host: accountHost,
				accountId: user.id,
				username: user.username,
				order: index,
			});
		}
	}

	const currentAccount = readJson('account') as { id?: string; username?: string; token?: string } | undefined;
	let currentAccountKey: string | null = existingCurrentAccountKey;
	if (typeof currentAccount?.id === 'string' && (!alreadyMigrated || accounts.has(authAccountKey(host, currentAccount.id)))) {
		const key = authAccountKey(host, currentAccount.id);
		const userCache = { ...currentAccount };
		delete userCache.token;
		mergeLegacyAccount(key, {
			host,
			accountId: currentAccount.id,
			username: currentAccount.username ?? currentAccount.id,
			token: currentAccount.token,
			userCache,
			status: 'active',
			order: 0,
		});
		currentAccountKey ??= key;
	}

	if (currentAccountKey == null || !accounts.has(currentAccountKey)) {
		const legacyCurrentAccountKey = typeof currentAccount?.id === 'string' ? authAccountKey(host, currentAccount.id) : null;
		currentAccountKey = legacyCurrentAccountKey != null && accounts.has(legacyCurrentAccountKey) ? legacyCurrentAccountKey : null;
	}

	await Promise.all([...pendingWrites.values()].map(account => putAuthAccount(account)));
	if (currentAccountKey !== existingCurrentAccountKey) {
		await setCurrentAuthAccountKey(currentAccountKey);
	}
	await putClientStorageMeta(AUTH_BOOK_MIGRATION_KEY, {
		version: 1,
		migratedAt: now,
	});
	return true;
}

async function migrateAuthBookWithLock(): Promise<boolean> {
	if (!('locks' in navigator)) return migrateAuthBook();
	const migration = navigator.locks.request(CLIENT_STORAGE_AUTH_MIGRATION_LOCK, () => migrateAuthBook());
	let timeoutId: number | undefined;
	const timeout = new Promise<boolean>(resolve => {
		timeoutId = window.setTimeout(() => {
			console.warn('Timed out waiting for the AuthBook migration lock');
			resolve(false);
		}, 5000);
	});
	try {
		return await Promise.race([migration, timeout]);
	} finally {
		if (timeoutId != null) window.clearTimeout(timeoutId);
	}
}

async function recoverCurrentAuthAccount(): Promise<void> {
	const current = getCurrentAuthAccountSnapshot();
	if (current?.token != null && current.status !== 'invalid') return;

	const recoveryControl = await getClientStorageMeta(CLIENT_STORAGE_AUTH_BOOT_RECOVERY_KEY);
	if ((recoveryControl?.value as { suppressed?: boolean } | undefined)?.suppressed === true) return;

	const nextAccount = getAuthAccountsSnapshot()
		.filter(account => account.host === host && account.token != null && account.status !== 'invalid' && account.userCache != null && typeof account.userCache === 'object' && !Array.isArray(account.userCache))
		.sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) || a.key.localeCompare(b.key))[0];

	await setCurrentAuthAccountKey(nextAccount?.key ?? null);
}

export async function bootstrapClientStorage(): Promise<void> {
	if (!window.indexedDB) return;

	try {
		if (!(await migrateAuthBookWithLock())) return;
		await hydrateAuthBook();
		await recoverCurrentAuthAccount();
		await hydratePreferenceWorkspace();
	} catch (err) {
		// Client storage hydration failure must not prevent the legacy boot fallback.
		console.error('Failed to bootstrap client storage', err);
	}
}
