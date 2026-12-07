/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { host } from '@@/js/config.js';
import { authAccountKey, CLIENT_STORAGE_STORES } from '@@/js/client-storage.js';
import type {
	ClientStoragePreferenceProfileDocument,
	ClientStorageSyncLink,
	ClientStorageSyncManifest,
	ClientStorageValueEntry,
} from '@@/js/client-storage.js';
import { createVisibilityAwareInterval } from '@@/js/interval.js';
import { getAuthAccountSnapshot, openClientStorageDb } from '@/client-storage/db.js';
import {
	composeLegacyPreferenceProfile,
	getPreferenceDocumentsSnapshot,
	replacePreferenceWorkspace,
	serializeSyncSubject,
} from '@/client-storage/preferences.js';
import { prefer } from '@/preferences.js';
import { PREF_DEF } from '@/preferences/def.js';
import { deepEqual } from '@/utility/deep-equal.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { $i } from '@/i.js';

const PROFILE_SYNC_SCOPE = ['client', 'preferences', 'v2', 'profiles'];
const LOCAL_ONLY_PREFERENCE_KEYS = new Set(['accounts']);

type RemoteProfileReplica = {
	schemaVersion: 2;
	profileDocument: ClientStoragePreferenceProfileDocument;
};

function requestToPromise<T = unknown>(request: IDBRequest<T>): Promise<T> {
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

async function getSyncLink(profileId: string): Promise<ClientStorageSyncLink | null> {
	const db = await openClientStorageDb();
	const transaction = db.transaction(CLIENT_STORAGE_STORES.syncLinks, 'readonly');
	const link = await requestToPromise<ClientStorageSyncLink | undefined>(
		transaction.objectStore(CLIENT_STORAGE_STORES.syncLinks).get(profileId),
	);
	return link ?? null;
}

async function putSyncLink(link: ClientStorageSyncLink): Promise<void> {
	const db = await openClientStorageDb();
	const transaction = db.transaction(CLIENT_STORAGE_STORES.syncLinks, 'readwrite');
	transaction.objectStore(CLIENT_STORAGE_STORES.syncLinks).put(link);
	await transactionDone(transaction);
}

function clone<T>(value: T): T {
	return JSON.parse(JSON.stringify(value));
}

function stripLocalOnlyValues(document: ClientStoragePreferenceProfileDocument): ClientStoragePreferenceProfileDocument {
	return {
		...clone(document),
		baseValues: Object.fromEntries(
			Object.entries(document.baseValues).filter(([key]) => !LOCAL_ONLY_PREFERENCE_KEYS.has(key)),
		),
	};
}

function stableStringify(value: unknown): string {
	if (Array.isArray(value)) {
		return `[${value.map(stableStringify).join(',')}]`;
	}
	if (value != null && typeof value === 'object') {
		return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`).join(',')}}`;
	}
	return JSON.stringify(value) ?? 'undefined';
}

function mergeEntryValues(key: string, local: ClientStorageValueEntry, remote: ClientStorageValueEntry): {
	entry: ClientStorageValueEntry;
	localChanged: boolean;
	remoteChanged: boolean;
} {
	if (deepEqual(local.value as any, remote.value as any)) {
		const entry = local.updatedAt >= remote.updatedAt ? clone(local) : clone(remote);
		return {
			entry,
			localChanged: !deepEqual(entry as any, local as any),
			remoteChanged: !deepEqual(entry as any, remote as any),
		};
	}

	const mergeStrategy = (PREF_DEF as Record<string, { mergeStrategy?: (a: any, b: any) => any } | undefined>)[key]?.mergeStrategy;
	if (mergeStrategy != null) {
		try {
			const mergedValue = mergeStrategy(clone(local.value), clone(remote.value));
			const entry: ClientStorageValueEntry = {
				value: mergedValue,
				updatedAt: Math.max(local.updatedAt, remote.updatedAt),
			};
			return {
				entry,
				localChanged: !deepEqual(entry as any, local as any),
				remoteChanged: !deepEqual(entry as any, remote as any),
			};
		} catch {
			// fall through to deterministic last-writer-wins merge
		}
	}

	let winner: ClientStorageValueEntry;
	if (local.updatedAt !== remote.updatedAt) {
		winner = local.updatedAt > remote.updatedAt ? local : remote;
	} else {
		winner = stableStringify(local.value) >= stableStringify(remote.value) ? local : remote;
	}

	return {
		entry: clone(winner),
		localChanged: winner !== local,
		remoteChanged: winner !== remote,
	};
}

export function mergeProfileDocuments(
	local: ClientStoragePreferenceProfileDocument,
	remote: ClientStoragePreferenceProfileDocument,
	manifest?: ClientStorageSyncManifest,
): {
	merged: ClientStoragePreferenceProfileDocument;
	localChanged: boolean;
	remoteChanged: boolean;
} {
	const mergedValues: Record<string, ClientStorageValueEntry> = {};
	let localChanged = false;
	let remoteChanged = false;
	const isKeySyncControlled = (key: string) => manifest?.policies[serializeSyncSubject(key, {})]?.enabled === true;

	for (const key of new Set([...Object.keys(local.baseValues), ...Object.keys(remote.baseValues)])) {
		const localEntry = local.baseValues[key];
		const remoteEntry = remote.baseValues[key];
		if (LOCAL_ONLY_PREFERENCE_KEYS.has(key)) {
			if (localEntry != null) mergedValues[key] = clone(localEntry);
			continue;
		}
		if (isKeySyncControlled(key)) {
			const preservedEntry = localEntry ?? remoteEntry;
			if (preservedEntry != null) mergedValues[key] = clone(preservedEntry);
			continue;
		}
		if (localEntry == null && remoteEntry != null) {
			mergedValues[key] = clone(remoteEntry);
			localChanged = true;
		} else if (localEntry != null && remoteEntry == null) {
			mergedValues[key] = clone(localEntry);
			remoteChanged = true;
		} else if (localEntry != null && remoteEntry != null) {
			const mergedEntry = mergeEntryValues(key, localEntry, remoteEntry);
			mergedValues[key] = mergedEntry.entry;
			localChanged ||= mergedEntry.localChanged;
			remoteChanged ||= mergedEntry.remoteChanged;
		}
	}

	const newerMetadata = local.modifiedAt >= remote.modifiedAt ? local : remote;
	const merged: ClientStoragePreferenceProfileDocument = {
		schemaVersion: 2,
		id: local.id,
		name: newerMetadata.name,
		version: newerMetadata.version,
		modifiedAt: Math.max(local.modifiedAt, remote.modifiedAt, ...Object.values(mergedValues).map(entry => entry.updatedAt)),
		baseValues: mergedValues,
	};

	const comparableValues = (values: Record<string, ClientStorageValueEntry>) => Object.fromEntries(
		Object.entries(values).filter(([key]) => !isKeySyncControlled(key) && !LOCAL_ONLY_PREFERENCE_KEYS.has(key)),
	);
	if (!deepEqual(comparableValues(local.baseValues) as any, comparableValues(mergedValues) as any) || local.name !== merged.name || local.version !== merged.version) {
		localChanged = true;
	}
	const remoteHasLocalOnlyValues = Object.keys(remote.baseValues).some(key => LOCAL_ONLY_PREFERENCE_KEYS.has(key));
	if (!deepEqual(comparableValues(remote.baseValues) as any, comparableValues(mergedValues) as any) || remote.name !== merged.name || remote.version !== merged.version || remoteHasLocalOnlyValues) {
		remoteChanged = true;
	}

	return { merged, localChanged, remoteChanged };
}

function registryKey(profileId: string): string {
	return profileId;
}

async function probeRegistryCapability(token: string): Promise<'supported' | 'unsupported' | 'unknown'> {
	try {
		await misskeyApi('i/registry/get-all-detail', {
			scope: PROFILE_SYNC_SCOPE,
		}, token);
		return 'supported';
	} catch (err) {
		if ((err as { code?: string }).code === 'UNKNOWN_API_ENDPOINT') return 'unsupported';
		return 'unknown';
	}
}

function getOwnerToken(owner: { host: string; accountId: string }): string | null {
	if (owner.host !== host) return null;
	const account = getAuthAccountSnapshot(authAccountKey(owner.host, owner.accountId));
	return account?.token ?? null;
}

async function reconcileProfile(link: ClientStorageSyncLink): Promise<void> {
	const token = getOwnerToken(link.owner);
	if (token == null) {
		await putSyncLink({ ...link, status: 'detached', updatedAt: Date.now() });
		return;
	}

	for (let attempt = 0; attempt < 3; attempt++) {
		const documents = getPreferenceDocumentsSnapshot();
		if (documents == null || documents.profileDocument.id !== link.profileId) return;
		const localDocument = documents.profileDocument;

		let remoteRevision: number | null = null;
		let remoteDocument: ClientStoragePreferenceProfileDocument | null = null;
		try {
			const remote = await misskeyApi('i/registry/get-detail', {
				scope: PROFILE_SYNC_SCOPE,
				key: registryKey(link.profileId),
			}, token);
			remoteRevision = remote.revision;
			const replica = remote.value as RemoteProfileReplica | undefined;
			if (replica?.schemaVersion === 2 && replica.profileDocument?.schemaVersion === 2 && replica.profileDocument.id === link.profileId) {
				remoteDocument = replica.profileDocument;
			}
		} catch (err) {
			if ((err as { code?: string }).code !== 'NO_SUCH_KEY') throw err;
		}

		if (remoteDocument == null) {
			try {
				await misskeyApi('i/registry/set', {
					scope: PROFILE_SYNC_SCOPE,
					key: registryKey(link.profileId),
					value: {
						schemaVersion: 2,
						profileDocument: stripLocalOnlyValues(localDocument),
					} satisfies RemoteProfileReplica,
					expectedRevision: null,
				}, token);
				return;
			} catch (err) {
				if ((err as { code?: string }).code === 'REGISTRY_CONFLICT') continue;
				throw err;
			}
		}

		const merge = mergeProfileDocuments(localDocument, remoteDocument, documents.manifest);

		if (merge.localChanged) {
			const nextDocuments = {
				...documents,
				profileDocument: merge.merged,
			};
			replacePreferenceWorkspace(
				composeLegacyPreferenceProfile(nextDocuments.profileDocument, nextDocuments.overlays, nextDocuments.manifest),
				nextDocuments,
			);
			prefer.reloadProfile();
		}

		if (!merge.remoteChanged && remoteDocument.modifiedAt === merge.merged.modifiedAt) return;

		try {
			await misskeyApi('i/registry/set', {
				scope: PROFILE_SYNC_SCOPE,
				key: registryKey(link.profileId),
				value: {
					schemaVersion: 2,
					profileDocument: stripLocalOnlyValues(merge.merged),
				} satisfies RemoteProfileReplica,
				expectedRevision: remoteRevision,
			}, token);
			return;
		} catch (err) {
			if ((err as { code?: string }).code === 'REGISTRY_CONFLICT') continue;
			throw err;
		}
	}

	throw new Error('preference profile sync conflict retry limit exceeded');
}

let started = false;
let syncing = false;
let syncPending = false;

async function syncNow(): Promise<void> {
	if (syncing) {
		syncPending = true;
		return;
	}
	syncing = true;
	try {
		do {
			syncPending = false;
			const documents = getPreferenceDocumentsSnapshot();
			if (documents == null) return;
			const link = await getSyncLink(documents.profileDocument.id);
			if (link?.status !== 'active') return;
			if (link.capability === 'unsupported') return;
			await reconcileProfile(link);
		} while (syncPending);
	} catch (err) {
		console.error('Failed to synchronize preference profile', err);
	} finally {
		syncing = false;
	}
}

function scheduleSync(): void {
	syncPending = true;
	window.setTimeout(() => {
		void syncNow();
	}, 500);
}

export function startPreferenceProfileSync(): void {
	if (started) return;
	started = true;
	prefer.on('committed', scheduleSync);
	createVisibilityAwareInterval(scheduleSync, 1000 * 60);
	void syncNow();
}

export async function getPreferenceProfileSyncState(): Promise<'active' | 'paused' | 'unsupported' | 'detached' | 'off'> {
	const documents = getPreferenceDocumentsSnapshot();
	if (documents == null) return 'off';
	const link = await getSyncLink(documents.profileDocument.id);
	return link?.status ?? 'off';
}

export async function setPreferenceProfileSyncEnabled(enabled: boolean): Promise<'active' | 'paused' | 'unsupported' | 'detached'> {
	if ($i == null) throw new Error('signed out');
	const documents = getPreferenceDocumentsSnapshot();
	if (documents == null) throw new Error('preference workspace is not ready');

	const existing = await getSyncLink(documents.profileDocument.id);
	const owner = existing?.owner ?? {
		host,
		accountId: $i.id,
	};
	const token = getOwnerToken(owner);
	const link: ClientStorageSyncLink = {
		schemaVersion: 2,
		profileId: documents.profileDocument.id,
		owner,
		registry: {
			scope: PROFILE_SYNC_SCOPE,
			key: registryKey(documents.profileDocument.id),
		},
		capability: existing?.capability ?? 'unknown',
		status: enabled ? 'active' : 'paused',
		updatedAt: Date.now(),
	};

	if (!enabled) {
		await putSyncLink(link);
		return link.status;
	}

	if (token == null) {
		link.status = 'detached';
		await putSyncLink(link);
		return link.status;
	}

	link.capability = await probeRegistryCapability(token);
	if (link.capability === 'unsupported') {
		link.status = 'unsupported';
	}
	await putSyncLink(link);
	if (link.status === 'active') {
		startPreferenceProfileSync();
		scheduleSync();
	}
	return link.status;
}
