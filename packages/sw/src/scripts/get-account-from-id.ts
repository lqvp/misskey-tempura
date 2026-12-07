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
	authAccountKey,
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

async function getAuthBookAccount(host: string, id: string): Promise<ClientStorageAuthAccount | undefined | null> {
	const db = await openClientStorageDb();
	try {
		if (!db.objectStoreNames.contains(CLIENT_STORAGE_STORES.authAccounts)) return null;
		const transaction = db.transaction(CLIENT_STORAGE_STORES.authAccounts, 'readonly');
		return await requestToPromise(transaction.objectStore(CLIENT_STORAGE_STORES.authAccounts).get(authAccountKey(host, id)));
	} finally {
		db.close();
	}
}

async function getAuthBookAccounts(host: string): Promise<ClientStorageAuthAccount[] | null> {
	const db = await openClientStorageDb();
	try {
		if (!db.objectStoreNames.contains(CLIENT_STORAGE_STORES.authAccounts)) return null;
		const transaction = db.transaction(CLIENT_STORAGE_STORES.authAccounts, 'readonly');
		const accounts = await requestToPromise(transaction.objectStore(CLIENT_STORAGE_STORES.authAccounts).getAll());
		return accounts.filter(account => account.host === host);
	} finally {
		db.close();
	}
}

export async function getAccounts(): Promise<StoredAccount[]> {
	const host = new URL(self.location.origin).host;

	try {
		const accounts = await getAuthBookAccounts(host);
		if (accounts != null) {
			return accounts
				.filter(account => account.status !== 'invalid' && account.token != null)
				.map(account => ({
					id: account.accountId,
					token: account.token!,
				}));
		}
	} catch (err) {
		console.warn('Failed to read AuthBook accounts', err);
	}

	try {
		return await get<StoredAccount[]>('accounts') ?? [];
	} catch (err) {
		console.warn('Failed to read legacy accounts', err);
		return [];
	}
}

export async function getAccountFromId(id: string): Promise<StoredAccount | undefined> {
	const host = new URL(self.location.origin).host;

	try {
		const account = await getAuthBookAccount(host, id);
		if (account !== null) {
			if (account?.status !== 'invalid' && account?.token != null) {
				return { id, token: account.token };
			}
			return undefined;
		}
	} catch (err) {
		console.warn('Failed to read AuthBook account', err);
	}

	try {
		const baseState = await get<{ accountTokens?: Record<string, string> }>('pizzax::base');
		const token = baseState?.accountTokens?.[host + '/' + id];
		if (token) {
			return { id, token };
		}
	} catch (err) {
		console.warn('Failed to read legacy account tokens', err);
	}

	console.log('Accounts are not recorded');
	return undefined;
}
