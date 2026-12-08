/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { get } from 'idb-keyval';
import type * as Misskey from 'misskey-js';
import {
	CLIENT_STORAGE_DB_NAME,
	CLIENT_STORAGE_DB_VERSION,
	CLIENT_STORAGE_STORES,
} from '@@/js/client-storage.js';
import type { ClientStorageAuthAccount } from '@@/js/client-storage.js';

type StoredAccount = Pick<Misskey.entities.SignupResponse, 'id' | 'token'>;

function openClientStorageDb(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(CLIENT_STORAGE_DB_NAME, CLIENT_STORAGE_DB_VERSION);
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
		request.onupgradeneeded = () => {
			// The frontend owns schema creation and migration. The service worker only reads it.
			request.transaction?.abort();
			reject(new Error('client storage database is not initialized'));
		};
	});
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

async function getAuthBookState(): Promise<{ accounts: ClientStorageAuthAccount[] | null; migrationComplete: boolean }> {
	const db = await openClientStorageDb();
	try {
		if (!db.objectStoreNames.contains(CLIENT_STORAGE_STORES.authAccounts)) {
			return { accounts: null, migrationComplete: false };
		}

		const hasMetaStore = db.objectStoreNames.contains(CLIENT_STORAGE_STORES.meta);
		const storeNames = hasMetaStore
			? [CLIENT_STORAGE_STORES.authAccounts, CLIENT_STORAGE_STORES.meta]
			: [CLIENT_STORAGE_STORES.authAccounts];
		const transaction = db.transaction(storeNames, 'readonly');
		const accountsRequest = requestToPromise<ClientStorageAuthAccount[]>(
			transaction.objectStore(CLIENT_STORAGE_STORES.authAccounts).getAll(),
		);
		const migrationRequest = hasMetaStore
			? requestToPromise<{ value?: { version?: number } } | undefined>(transaction.objectStore(CLIENT_STORAGE_STORES.meta).get('authBookMigration'))
			: Promise.resolve(undefined);
		const [accounts, migration] = await Promise.all([accountsRequest, migrationRequest]);
		return {
			accounts,
			migrationComplete: migration?.value?.version === 1,
		};
	} finally {
		db.close();
	}
}

function usableAuthBookAccount(account: ClientStorageAuthAccount | undefined, id: string): StoredAccount | undefined {
	return account?.status !== 'invalid' && account?.token != null
		? { id, token: account.token }
		: undefined;
}

async function getLegacyAccounts(host: string): Promise<StoredAccount[]> {
	const baseState = await get<{ accountTokens?: Record<string, string> }>('pizzax::base');
	return Object.entries(baseState?.accountTokens ?? {})
		.filter(([key, token]) => key.startsWith(host + '/') && typeof token === 'string')
		.map(([key, token]) => ({
			id: key.slice(host.length + 1),
			token,
		}));
}

async function getLegacyAccountFromId(host: string, id: string): Promise<StoredAccount | undefined> {
	const baseState = await get<{ accountTokens?: Record<string, string> }>('pizzax::base');
	const token = baseState?.accountTokens?.[host + '/' + id];
	return token ? { id, token } : undefined;
}

export async function getAccounts(): Promise<StoredAccount[]> {
	const host = new URL(self.location.origin).host;

	let authBookAccounts: ClientStorageAuthAccount[] | null = null;
	let migrationComplete = false;
	try {
		const state = await getAuthBookState();
		authBookAccounts = state.accounts?.filter(account => account.host === host) ?? null;
		migrationComplete = state.migrationComplete;
	} catch (err) {
		console.warn('Failed to read AuthBook accounts', err);
	}

	const authBookResult = (authBookAccounts ?? [])
		.map(account => usableAuthBookAccount(account, account.accountId))
		.filter((account): account is StoredAccount => account != null);

	// Once migration completed, an absent AuthBook row is authoritative: it may
	// represent an explicit account removal and must not be resurrected from
	// legacy storage. Before completion the AuthBook can be empty or partial,
	// so legacy rows are still needed for push delivery.
	if (migrationComplete) return authBookResult;

	try {
		const merged = new Map<string, StoredAccount>();
		for (const account of await getLegacyAccounts(host)) {
			merged.set(account.id, account);
		}
		for (const account of authBookResult) {
			merged.set(account.id, account);
		}
		return [...merged.values()];
	} catch (err) {
		console.warn('Failed to read legacy accounts', err);
		return authBookResult;
	}
}

export async function getAccountFromId(id: string): Promise<StoredAccount | undefined> {
	const host = new URL(self.location.origin).host;

	let authBookAccount: ClientStorageAuthAccount | undefined;
	let migrationComplete = false;
	try {
		const state = await getAuthBookState();
		authBookAccount = state.accounts?.find(account => account.host === host && account.accountId === id);
		migrationComplete = state.migrationComplete;
		const usable = usableAuthBookAccount(authBookAccount, id);
		if (usable != null) return usable;
		if (migrationComplete) return undefined;
	} catch (err) {
		console.warn('Failed to read AuthBook account', err);
	}

	try {
		const legacy = await getLegacyAccountFromId(host, id);
		if (legacy != null) return legacy;
	} catch (err) {
		console.warn('Failed to read legacy account tokens', err);
	}

	console.log('Accounts are not recorded');
	return undefined;
}
