/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	CLIENT_STORAGE_AUTH_BOOT_RECOVERY_KEY,
	CLIENT_STORAGE_AUTH_DELETED_ACCOUNTS_KEY,
	CLIENT_STORAGE_AUTH_MIGRATION_LOCK,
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
let dbInstance: IDBDatabase | null = null;

let authBookHydrated = false;
const authBookAccounts = new Map<string, ClientStorageAuthAccount>();
let currentAuthAccountKeyMemory: string | null = null;

function cloneAuthAccount(account: ClientStorageAuthAccount): ClientStorageAuthAccount {
	return structuredClone(account);
}

export function isAuthBookHydrated(): boolean {
	return authBookHydrated;
}

export function getAuthAccountSnapshot(key: string): ClientStorageAuthAccount | undefined {
	const account = authBookAccounts.get(key);
	return account == null ? undefined : cloneAuthAccount(account);
}

export function getAuthAccountsSnapshot(): ClientStorageAuthAccount[] {
	return [...authBookAccounts.values()].map(cloneAuthAccount);
}

export function getCurrentAuthAccountKeySnapshot(): string | null {
	return currentAuthAccountKeyMemory;
}

export function getCurrentAuthAccountSnapshot(): ClientStorageAuthAccount | undefined {
	return currentAuthAccountKeyMemory == null ? undefined : getAuthAccountSnapshot(currentAuthAccountKeyMemory);
}

export async function hydrateAuthBook(): Promise<void> {
	const db = await openClientStorageDb();
	const transaction = db.transaction([
		CLIENT_STORAGE_STORES.authAccounts,
		CLIENT_STORAGE_STORES.authMeta,
	], 'readonly');
	const [accounts, currentRecord] = await Promise.all([
		requestToPromise(transaction.objectStore(CLIENT_STORAGE_STORES.authAccounts).getAll()),
		requestToPromise<{ key: string; value: string | null } | undefined>(
			transaction.objectStore(CLIENT_STORAGE_STORES.authMeta).get('currentAccountKey'),
		),
	]);

	authBookAccounts.clear();
	for (const account of accounts) {
		authBookAccounts.set(account.key, cloneAuthAccount(account));
	}
	currentAuthAccountKeyMemory = currentRecord?.value ?? null;
	authBookHydrated = true;
}

type ClientStorageControlMessage =
	| { type: 'shutdown' }
	| { type: 'cancel-shutdown' };

const clientStorageControlChannel = new BroadcastChannel<ClientStorageControlMessage>('client-storage-control');
let clientStorageShutdown = false;

type AuthBookSyncMessage =
	| { type: 'put'; account: ClientStorageAuthAccount }
	| { type: 'delete'; key: string }
	| { type: 'current'; key: string | null }
	| { type: 'replace'; accounts: ClientStorageAuthAccount[]; currentAccountKey: string | null };

const authBookSyncChannel = new BroadcastChannel<AuthBookSyncMessage>('client-storage-auth');

authBookSyncChannel.addEventListener('message', event => {
	const message = event.data;
	if (message.type === 'put') {
		authBookAccounts.set(message.account.key, cloneAuthAccount(message.account));
	} else if (message.type === 'delete') {
		authBookAccounts.delete(message.key);
		if (currentAuthAccountKeyMemory === message.key) {
			currentAuthAccountKeyMemory = null;
		}
	} else if (message.type === 'current') {
		currentAuthAccountKeyMemory = message.key;
	} else if (message.type === 'replace') {
		authBookAccounts.clear();
		for (const account of message.accounts) {
			authBookAccounts.set(account.key, cloneAuthAccount(account));
		}
		currentAuthAccountKeyMemory = message.currentAccountKey;
	}
});

clientStorageControlChannel.addEventListener('message', event => {
	if (event.data.type === 'shutdown') {
		clientStorageShutdown = true;
		void closeClientStorageDb();
	} else if (event.data.type === 'cancel-shutdown') {
		clientStorageShutdown = false;
	}
});

export function requestClientStorageClose(): void {
	clientStorageShutdown = true;
	clientStorageControlChannel.postMessage({ type: 'shutdown' });
}

export function cancelClientStorageClose(): void {
	clientStorageShutdown = false;
	clientStorageControlChannel.postMessage({ type: 'cancel-shutdown' });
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
	dbInstance = null;
}

export function openClientStorageDb(): Promise<IDBDatabase> {
	if (clientStorageShutdown) {
		return Promise.reject(new Error('client storage is shutting down'));
	}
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
			if (!db.objectStoreNames.contains(CLIENT_STORAGE_STORES.preferenceProfiles)) {
				db.createObjectStore(CLIENT_STORAGE_STORES.preferenceProfiles, { keyPath: 'id' });
			}
			if (!db.objectStoreNames.contains(CLIENT_STORAGE_STORES.preferenceOverlays)) {
				db.createObjectStore(CLIENT_STORAGE_STORES.preferenceOverlays, { keyPath: 'key' });
			}
			if (!db.objectStoreNames.contains(CLIENT_STORAGE_STORES.syncManifests)) {
				db.createObjectStore(CLIENT_STORAGE_STORES.syncManifests, { keyPath: 'profileId' });
			}
			if (!db.objectStoreNames.contains(CLIENT_STORAGE_STORES.syncLinks)) {
				db.createObjectStore(CLIENT_STORAGE_STORES.syncLinks, { keyPath: 'profileId' });
			}
			if (!db.objectStoreNames.contains(CLIENT_STORAGE_STORES.clientState)) {
				db.createObjectStore(CLIENT_STORAGE_STORES.clientState, { keyPath: 'key' });
			}
		};

		request.onsuccess = () => {
			const db = request.result;
			dbInstance = db;
			db.onversionchange = () => {
				db.close();
				if (dbInstance === db) {
					dbInstance = null;
					dbPromise = null;
				}
			};
			resolve(db);
		};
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

export async function putAuthAccount(
	account: ClientStorageAuthAccount,
	options: { requireNonInvalidExisting?: boolean } = {},
): Promise<boolean> {
	const db = await openClientStorageDb();
	const transaction = db.transaction(CLIENT_STORAGE_STORES.authAccounts, 'readwrite');
	const store = transaction.objectStore(CLIENT_STORAGE_STORES.authAccounts);
	if (options.requireNonInvalidExisting === true) {
		const existing = await requestToPromise<ClientStorageAuthAccount | undefined>(store.get(account.key));
		if (existing == null || existing.status === 'invalid') {
			await transactionDone(transaction);
			return false;
		}
	}
	store.put(account);
	await transactionDone(transaction);
	authBookAccounts.set(account.key, cloneAuthAccount(account));
	authBookSyncChannel.postMessage({ type: 'put', account });
	return true;
}

async function deleteAuthAccountInTransaction(key: string, options: { suppressBootRecovery?: boolean }): Promise<void> {
	const db = await openClientStorageDb();
	const transaction = db.transaction([
		CLIENT_STORAGE_STORES.authAccounts,
		CLIENT_STORAGE_STORES.authMeta,
		CLIENT_STORAGE_STORES.meta,
	], 'readwrite');
	transaction.objectStore(CLIENT_STORAGE_STORES.authAccounts).delete(key);
	const currentRecord = await requestToPromise<{ key: string; value: string | null } | undefined>(
		transaction.objectStore(CLIENT_STORAGE_STORES.authMeta).get('currentAccountKey'),
	);
	const shouldClearCurrent = currentRecord?.value === key;
	if (shouldClearCurrent) {
		transaction.objectStore(CLIENT_STORAGE_STORES.authMeta).put({ key: 'currentAccountKey', value: null });
	}
	const deletedRecord = await requestToPromise<ClientStorageMetaRecord | undefined>(
		transaction.objectStore(CLIENT_STORAGE_STORES.meta).get(CLIENT_STORAGE_AUTH_DELETED_ACCOUNTS_KEY),
	);
	const deletedKeys = new Set(
		Array.isArray((deletedRecord?.value as { keys?: unknown } | undefined)?.keys)
			? (deletedRecord?.value as { keys: unknown[] }).keys.filter((value): value is string => typeof value === 'string')
			: [],
	);
	deletedKeys.add(key);
	transaction.objectStore(CLIENT_STORAGE_STORES.meta).put({
		key: CLIENT_STORAGE_AUTH_DELETED_ACCOUNTS_KEY,
		value: {
			keys: [...deletedKeys],
			updatedAt: Date.now(),
		},
	});
	if (options.suppressBootRecovery === true || shouldClearCurrent) {
		transaction.objectStore(CLIENT_STORAGE_STORES.meta).put({
			key: CLIENT_STORAGE_AUTH_BOOT_RECOVERY_KEY,
			value: {
				suppressed: true,
				updatedAt: Date.now(),
			},
		});
	}
	await transactionDone(transaction);

	authBookAccounts.delete(key);
	if (shouldClearCurrent && currentAuthAccountKeyMemory === key) {
		currentAuthAccountKeyMemory = null;
	}
	authBookSyncChannel.postMessage({ type: 'delete', key });
}

export async function deleteAuthAccount(key: string, options: { suppressBootRecovery?: boolean } = {}): Promise<void> {
	if ('locks' in navigator) {
		return navigator.locks.request(CLIENT_STORAGE_AUTH_MIGRATION_LOCK, () => deleteAuthAccountInTransaction(key, options));
	}
	return deleteAuthAccountInTransaction(key, options);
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
	currentAuthAccountKeyMemory = key;
	const db = await openClientStorageDb();
	const transaction = db.transaction(CLIENT_STORAGE_STORES.authMeta, 'readwrite');
	transaction.objectStore(CLIENT_STORAGE_STORES.authMeta).put({ key: 'currentAccountKey', value: key });
	await transactionDone(transaction);
	authBookSyncChannel.postMessage({ type: 'current', key });
}

export async function replaceAuthBook(accounts: ClientStorageAuthAccount[], currentAccountKey: string | null): Promise<void> {
	authBookAccounts.clear();
	for (const account of accounts) {
		authBookAccounts.set(account.key, cloneAuthAccount(account));
	}
	currentAuthAccountKeyMemory = currentAccountKey;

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
	authBookSyncChannel.postMessage({ type: 'replace', accounts, currentAccountKey });
}
