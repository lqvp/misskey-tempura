/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	CLIENT_STORAGE_DB_NAME,
	CLIENT_STORAGE_DB_VERSION,
	CLIENT_STORAGE_STORES,
} from '@@/js/client-storage.js';
import type {
	ClientStorageAuthAccount,
	ClientStorageMetaRecord,
} from '@@/js/client-storage.js';
import { TypedBroadcastChannel as BroadcastChannel } from '@/utility/typed-broadcast-channel.js';

let dbPromise: Promise<IDBDatabase> | null = null;

const clientStorageControlChannel = new BroadcastChannel<'close'>('client-storage-control');

clientStorageControlChannel.addEventListener('message', () => {
	void closeClientStorageDb();
});

export function requestClientStorageClose(): void {
	clientStorageControlChannel.postMessage('close');
}

export async function closeClientStorageDb(): Promise<void> {
	if (dbPromise == null) return;
	try {
		const db = await dbPromise;
		db.close();
	} catch {
		// noop
	}
	dbPromise = null;
}

export function openClientStorageDb(): Promise<IDBDatabase> {
	if (dbPromise) return dbPromise;

	dbPromise = new Promise((resolve, reject) => {
		const request = indexedDB.open(CLIENT_STORAGE_DB_NAME, CLIENT_STORAGE_DB_VERSION);

		request.onupgradeneeded = () => {
			const db = request.result;
			if (!db.objectStoreNames.contains(CLIENT_STORAGE_STORES.meta)) {
				db.createObjectStore(CLIENT_STORAGE_STORES.meta, { keyPath: 'key' });
			}
			if (!db.objectStoreNames.contains(CLIENT_STORAGE_STORES.authAccounts)) {
				db.createObjectStore(CLIENT_STORAGE_STORES.authAccounts, { keyPath: 'key' });
			}
			if (!db.objectStoreNames.contains(CLIENT_STORAGE_STORES.authMeta)) {
				db.createObjectStore(CLIENT_STORAGE_STORES.authMeta, { keyPath: 'key' });
			}
		};

		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
		request.onblocked = () => reject(new Error('client storage database upgrade is blocked'));
	});

	dbPromise.catch(() => {
		dbPromise = null;
	});

	return dbPromise;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
	return new Promise((resolve, reject) => {
		transaction.oncomplete = () => resolve();
		transaction.onabort = () => reject(transaction.error);
		transaction.onerror = () => reject(transaction.error);
	});
}

export async function getClientStorageMeta(key: string): Promise<ClientStorageMetaRecord | undefined> {
	const db = await openClientStorageDb();
	const transaction = db.transaction(CLIENT_STORAGE_STORES.meta, 'readonly');
	return requestToPromise(transaction.objectStore(CLIENT_STORAGE_STORES.meta).get(key));
}

export async function putClientStorageMeta(key: string, value: unknown): Promise<void> {
	const db = await openClientStorageDb();
	const transaction = db.transaction(CLIENT_STORAGE_STORES.meta, 'readwrite');
	transaction.objectStore(CLIENT_STORAGE_STORES.meta).put({ key, value });
	await transactionDone(transaction);
}

export async function getAuthAccount(key: string): Promise<ClientStorageAuthAccount | undefined> {
	const db = await openClientStorageDb();
	const transaction = db.transaction(CLIENT_STORAGE_STORES.authAccounts, 'readonly');
	return requestToPromise(transaction.objectStore(CLIENT_STORAGE_STORES.authAccounts).get(key));
}

export async function getAllAuthAccounts(): Promise<ClientStorageAuthAccount[]> {
	const db = await openClientStorageDb();
	const transaction = db.transaction(CLIENT_STORAGE_STORES.authAccounts, 'readonly');
	return requestToPromise(transaction.objectStore(CLIENT_STORAGE_STORES.authAccounts).getAll());
}

export async function putAuthAccount(account: ClientStorageAuthAccount): Promise<void> {
	const db = await openClientStorageDb();
	const transaction = db.transaction(CLIENT_STORAGE_STORES.authAccounts, 'readwrite');
	transaction.objectStore(CLIENT_STORAGE_STORES.authAccounts).put(account);
	await transactionDone(transaction);
}

export async function deleteAuthAccount(key: string): Promise<void> {
	const db = await openClientStorageDb();
	const transaction = db.transaction(CLIENT_STORAGE_STORES.authAccounts, 'readwrite');
	transaction.objectStore(CLIENT_STORAGE_STORES.authAccounts).delete(key);
	await transactionDone(transaction);
}

export async function getCurrentAuthAccountKey(): Promise<string | null> {
	const db = await openClientStorageDb();
	const transaction = db.transaction(CLIENT_STORAGE_STORES.authMeta, 'readonly');
	const record = await requestToPromise<{ key: string; value: string | null } | undefined>(
		transaction.objectStore(CLIENT_STORAGE_STORES.authMeta).get('currentAccountKey'),
	);
	return record?.value ?? null;
}

export async function setCurrentAuthAccountKey(key: string | null): Promise<void> {
	const db = await openClientStorageDb();
	const transaction = db.transaction(CLIENT_STORAGE_STORES.authMeta, 'readwrite');
	transaction.objectStore(CLIENT_STORAGE_STORES.authMeta).put({ key: 'currentAccountKey', value: key });
	await transactionDone(transaction);
}

export async function replaceAuthBook(accounts: ClientStorageAuthAccount[], currentAccountKey: string | null): Promise<void> {
	const db = await openClientStorageDb();
	const transaction = db.transaction([
		CLIENT_STORAGE_STORES.authAccounts,
		CLIENT_STORAGE_STORES.authMeta,
	], 'readwrite');

	const accountsStore = transaction.objectStore(CLIENT_STORAGE_STORES.authAccounts);
	accountsStore.clear();
	for (const account of accounts) {
		accountsStore.put(account);
	}
	transaction.objectStore(CLIENT_STORAGE_STORES.authMeta).put({ key: 'currentAccountKey', value: currentAccountKey });

	await transactionDone(transaction);
}
