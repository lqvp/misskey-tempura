/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { host } from '@@/js/config.js';
import { authAccountKey, CLIENT_STORAGE_STORES, LOCAL_ONLY_PREFERENCE_KEYS } from '@@/js/client-storage.js';
import type {
	ClientStoragePreferenceOverlayDocument,
	ClientStoragePreferenceProfileDocument,
	ClientStorageItemClock,
	ClientStoragePreferenceSlot,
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
import { sameOpenaiBaseUrl } from '@/utility/tempura-script/llm/endpoint.js';
import { compareLogicalClocks, mergeLogicalClocks } from '@/utility/logical-clock.js';

const PROFILE_SYNC_SCOPE = ['client', 'preferences', 'v2', 'profiles'];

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

function isKeySyncControlled(key: string, manifest?: ClientStorageSyncManifest): boolean {
	return manifest?.policies[serializeSyncSubject(key, {})]?.enabled === true;
}

function stripNonPortableValues(
	document: ClientStoragePreferenceProfileDocument,
	manifest?: ClientStorageSyncManifest,
): ClientStoragePreferenceProfileDocument {
	return {
		...clone(document),
		baseValues: Object.fromEntries(
			Object.entries(document.baseValues).filter(([key]) =>
				!LOCAL_ONLY_PREFERENCE_KEYS.has(key) && !isKeySyncControlled(key, manifest),
			),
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

function includesDeepValue(values: unknown[], expected: unknown): boolean {
	return values.some(value => deepEqual(value as any, expected as any));
}

function mergeItemClocks(
	local: ClientStorageItemClock[] | undefined,
	remote: ClientStorageItemClock[] | undefined,
): ClientStorageItemClock[] {
	const merged: ClientStorageItemClock[] = [];
	for (const item of [...(local ?? []), ...(remote ?? [])]) {
		const existing = merged.find(candidate => deepEqual(candidate.value as any, item.value as any));
		if (existing == null) {
			merged.push(clone(item));
		} else if (compareLogicalClocks(item.clock, existing.clock, item.updatedAt, existing.updatedAt) > 0) {
			existing.updatedAt = item.updatedAt;
			existing.clock = item.clock == null ? undefined : clone(item.clock);
		}
	}
	return merged;
}

function isReaddedAfterTombstone(
	entry: ClientStorageValueEntry,
	tombstone: NonNullable<ClientStorageValueEntry['itemTombstones']>[number],
): boolean {
	if (!Array.isArray(entry.value) || !includesDeepValue(entry.value, tombstone.value)) return false;
	const addition = (entry.itemAdditions ?? []).find(candidate => deepEqual(candidate.value as any, tombstone.value as any));
	return addition != null && compareLogicalClocks(addition.clock, tombstone.clock, addition.updatedAt, tombstone.updatedAt) > 0;
}

function applyItemTombstones(
	value: unknown,
	itemTombstones: NonNullable<ClientStorageValueEntry['itemTombstones']>,
	local: ClientStorageValueEntry,
	remote: ClientStorageValueEntry,
): {
	value: unknown;
	itemTombstones: NonNullable<ClientStorageValueEntry['itemTombstones']>;
} {
	if (!Array.isArray(value)) return { value, itemTombstones };

	const readdedValues: unknown[] = [];
	const filteredValue = value.filter(item => {
		const tombstone = itemTombstones.find(candidate => deepEqual(candidate.value as any, item as any));
		if (tombstone == null) return true;
		const readded = isReaddedAfterTombstone(local, tombstone) || isReaddedAfterTombstone(remote, tombstone);
		if (readded) readdedValues.push(item);
		return readded;
	});

	return {
		value: filteredValue,
		itemTombstones: itemTombstones.filter(tombstone =>
			!readdedValues.some(item => deepEqual(item as any, tombstone.value as any)),
		),
	};
}

function mergeEntryValues(key: string, local: ClientStorageValueEntry, remote: ClientStorageValueEntry): {
	entry: ClientStorageValueEntry;
	localChanged: boolean;
	remoteChanged: boolean;
} {
	if (deepEqual(local.value as any, remote.value as any)) {
		const entry = compareLogicalClocks(local.clock, remote.clock, local.updatedAt, remote.updatedAt) >= 0 ? clone(local) : clone(remote);
		let itemTombstones = mergeItemClocks(local.itemTombstones, remote.itemTombstones);
		const itemAdditions = mergeItemClocks(local.itemAdditions, remote.itemAdditions);
		entry.updatedAt = Math.max(local.updatedAt, remote.updatedAt);
		entry.clock = mergeLogicalClocks(local.clock, remote.clock, local.updatedAt, remote.updatedAt);
		if (Array.isArray(entry.value)) {
			const resolved = applyItemTombstones(entry.value, itemTombstones, local, remote);
			entry.value = resolved.value;
			itemTombstones = resolved.itemTombstones;
		}
		if (itemAdditions.length > 0) {
			entry.itemAdditions = itemAdditions;
		} else {
			delete entry.itemAdditions;
		}
		if (itemTombstones.length > 0) {
			entry.itemTombstones = itemTombstones;
		} else {
			delete entry.itemTombstones;
		}
		return {
			entry,
			localChanged: !deepEqual(entry as any, local as any),
			remoteChanged: !deepEqual(entry as any, remote as any),
		};
	}

	const mergeStrategy = (PREF_DEF as Record<string, { mergeStrategy?: (a: any, b: any) => any } | undefined>)[key]?.mergeStrategy;
	if (mergeStrategy != null) {
		try {
			let mergedValue = mergeStrategy(clone(local.value), clone(remote.value));
			let itemTombstones = mergeItemClocks(local.itemTombstones, remote.itemTombstones);
			const itemAdditions = mergeItemClocks(local.itemAdditions, remote.itemAdditions);
			if (Array.isArray(mergedValue)) {
				const resolved = applyItemTombstones(mergedValue, itemTombstones, local, remote);
				mergedValue = resolved.value;
				itemTombstones = resolved.itemTombstones;
			}
			const entry: ClientStorageValueEntry = {
				value: mergedValue,
				updatedAt: Math.max(local.updatedAt, remote.updatedAt),
				clock: mergeLogicalClocks(local.clock, remote.clock, local.updatedAt, remote.updatedAt),
				...(itemAdditions.length > 0 ? { itemAdditions } : {}),
				...(itemTombstones.length > 0 ? { itemTombstones } : {}),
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
	const clockOrder = compareLogicalClocks(local.clock, remote.clock, local.updatedAt, remote.updatedAt);
	if (clockOrder !== 0) {
		winner = clockOrder > 0 ? local : remote;
	} else {
		winner = stableStringify(local.value) >= stableStringify(remote.value) ? local : remote;
	}

	const entry = clone(winner);
	entry.clock = mergeLogicalClocks(local.clock, remote.clock, local.updatedAt, remote.updatedAt);
	entry.updatedAt = Math.max(local.updatedAt, remote.updatedAt);
	let itemTombstones = mergeItemClocks(local.itemTombstones, remote.itemTombstones);
	const itemAdditions = mergeItemClocks(local.itemAdditions, remote.itemAdditions);
	if (Array.isArray(entry.value)) {
		const resolved = applyItemTombstones(entry.value, itemTombstones, local, remote);
		entry.value = resolved.value;
		itemTombstones = resolved.itemTombstones;
	}
	if (itemAdditions.length > 0) {
		entry.itemAdditions = itemAdditions;
	} else {
		delete entry.itemAdditions;
	}
	if (itemTombstones.length > 0) {
		entry.itemTombstones = itemTombstones;
	} else {
		delete entry.itemTombstones;
	}

	return {
		entry,
		localChanged: !deepEqual(entry as any, local as any),
		remoteChanged: !deepEqual(entry as any, remote as any),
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
	const mergedValues: Record<string, ClientStorageValueEntry> = Object.create(null);
	let localChanged = false;
	let remoteChanged = false;
	const keySyncControlled = (key: string) => isKeySyncControlled(key, manifest);

	for (const key of new Set([...Object.keys(local.baseValues), ...Object.keys(remote.baseValues)])) {
		const localEntry = local.baseValues[key];
		const remoteEntry = remote.baseValues[key];
		if (LOCAL_ONLY_PREFERENCE_KEYS.has(key)) {
			if (localEntry != null) mergedValues[key] = clone(localEntry);
			continue;
		}
		if (keySyncControlled(key)) {
			if (localEntry != null) mergedValues[key] = clone(localEntry);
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
		Object.entries(values).filter(([key]) => !keySyncControlled(key) && !LOCAL_ONLY_PREFERENCE_KEYS.has(key)),
	);
	if (!deepEqual(comparableValues(local.baseValues) as any, comparableValues(mergedValues) as any) || local.name !== merged.name || local.version !== merged.version) {
		localChanged = true;
	}
	const remoteHasNonPortableValues = Object.keys(remote.baseValues).some(key => LOCAL_ONLY_PREFERENCE_KEYS.has(key) || keySyncControlled(key));
	if (!deepEqual(comparableValues(remote.baseValues) as any, comparableValues(mergedValues) as any) || remote.name !== merged.name || remote.version !== merged.version || remoteHasNonPortableValues) {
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
	if (account == null || account.status === 'invalid') return null;
	return account.token ?? null;
}

function normalizePreferenceSlot(slot: ClientStoragePreferenceSlot | undefined): Required<ClientStoragePreferenceSlot> {
	return {
		server: slot?.server ?? null,
		account: slot?.account ?? null,
		device: slot?.device ?? null,
	};
}

function samePreferenceSlot(a: ClientStoragePreferenceSlot | undefined, b: ClientStoragePreferenceSlot | undefined): boolean {
	const left = normalizePreferenceSlot(a);
	const right = normalizePreferenceSlot(b);
	return left.server === right.server && left.account === right.account && left.device === right.device;
}

function overlayEntry(
	overlays: ClientStoragePreferenceOverlayDocument[],
	key: string,
	slot: ClientStoragePreferenceSlot | undefined,
	exact: boolean,
): ClientStorageValueEntry | undefined {
	const normalized = normalizePreferenceSlot(slot);
	const overlay = overlays.find(candidate => exact
		? samePreferenceSlot(candidate.slot, normalized)
		: samePreferenceSlot(candidate.slot, {
			server: normalized.server,
			account: null,
			device: null,
		}));
	return overlay?.values[key];
}

function effectiveOpenaiBaseUrl(
	document: ClientStoragePreferenceProfileDocument,
	overlays: ClientStoragePreferenceOverlayDocument[],
	slot: ClientStoragePreferenceSlot | undefined,
): unknown {
	const normalized = normalizePreferenceSlot(slot);
	if (normalized.account != null) {
		const accountValue = overlayEntry(overlays, 'openaiBaseUrl', slot, true);
		if (accountValue != null) return accountValue.value;
	}
	if (normalized.server != null) {
		const serverValue = overlayEntry(overlays, 'openaiBaseUrl', slot, false);
		if (serverValue != null) return serverValue.value;
	}
	return document.baseValues.openaiBaseUrl?.value;
}

function clearOpenaiTokenWhenEndpointChanged(
	local: ClientStoragePreferenceProfileDocument,
	merged: ClientStoragePreferenceProfileDocument,
): boolean {
	const before = local.baseValues.openaiBaseUrl?.value;
	const after = merged.baseValues.openaiBaseUrl?.value;
	if (sameOpenaiBaseUrl(before, after)) return false;
	const tokenEntry = merged.baseValues.openaiToken;
	if (tokenEntry == null) return false;
	tokenEntry.value = null;
	tokenEntry.updatedAt = Date.now();
	merged.modifiedAt = Math.max(merged.modifiedAt, tokenEntry.updatedAt);
	return true;
}

function clearOpenaiOverlayTokensWhenEndpointChanged(
	local: ClientStoragePreferenceProfileDocument,
	merged: ClientStoragePreferenceProfileDocument,
	overlays: ClientStoragePreferenceOverlayDocument[],
): { overlays: ClientStoragePreferenceOverlayDocument[]; changed: boolean } {
	let changed = false;
	const nextOverlays = overlays.map(overlay => {
		const tokenEntry = overlay.values.openaiToken;
		if (tokenEntry?.value == null) return overlay;
		const before = effectiveOpenaiBaseUrl(local, overlays, overlay.slot);
		const after = effectiveOpenaiBaseUrl(merged, overlays, overlay.slot);
		if (sameOpenaiBaseUrl(before, after)) return overlay;

		changed = true;
		const updatedAt = Date.now();
		return {
			...clone(overlay),
			updatedAt,
			values: {
				...clone(overlay.values),
				openaiToken: {
					...clone(tokenEntry),
					value: null,
					updatedAt,
				},
			},
		};
	});
	return { overlays: nextOverlays, changed };
}

async function isActiveSyncLink(profileId: string): Promise<boolean> {
	const current = await getSyncLink(profileId);
	return current?.status === 'active';
}

async function recordSyncError(profileId: string, error: unknown): Promise<void> {
	const current = await getSyncLink(profileId);
	if (current == null) return;
	const lastError = error instanceof Error ? error.message : String(error);
	if (current.lastError === lastError) return;
	await putSyncLink({
		...current,
		lastError,
		updatedAt: Date.now(),
	});
}

async function clearSyncError(profileId: string): Promise<void> {
	const current = await getSyncLink(profileId);
	if (current?.lastError == null) return;
	const next = { ...current, updatedAt: Date.now() };
	delete next.lastError;
	await putSyncLink(next);
}

async function reconcileProfile(link: ClientStorageSyncLink): Promise<void> {
	const token = getOwnerToken(link.owner);
	if (token == null) {
		await putSyncLink({ ...link, status: 'detached', lastError: 'Sync owner credential is unavailable', updatedAt: Date.now() });
		return;
	}

	for (let attempt = 0; attempt < 3; attempt++) {
		const initialDocuments = getPreferenceDocumentsSnapshot();
		if (initialDocuments == null || initialDocuments.profileDocument.id !== link.profileId) return;

		let remoteRevision: number | null = null;
		let remoteDocument: ClientStoragePreferenceProfileDocument | null = null;
		let remoteExists = false;
		let remoteSchemaVersion: unknown;
		try {
			const remote = await misskeyApi('i/registry/get-detail', {
				scope: PROFILE_SYNC_SCOPE,
				key: registryKey(link.profileId),
			}, token);
			remoteExists = true;
			remoteRevision = remote.revision;
			const replica = remote.value as RemoteProfileReplica | undefined;
			remoteSchemaVersion = replica?.schemaVersion;
			if (replica?.schemaVersion === 2 && replica.profileDocument?.schemaVersion === 2 && replica.profileDocument.id === link.profileId) {
				remoteDocument = replica.profileDocument;
			}
		} catch (err) {
			if ((err as { code?: string }).code !== 'NO_SUCH_KEY') throw err;
		}

		if (!(await isActiveSyncLink(link.profileId))) return;

		const documents = getPreferenceDocumentsSnapshot();
		if (documents == null || documents.profileDocument.id !== link.profileId) return;
		const localDocument = documents.profileDocument;

		if (remoteDocument == null) {
			if (remoteExists && remoteSchemaVersion !== 2) {
				await putSyncLink({ ...link, status: 'paused', lastError: 'Preference profile replica has an incompatible schema', updatedAt: Date.now() });
				console.error('Preference profile replica has an incompatible schema');
				return;
			}
			if (!(await isActiveSyncLink(link.profileId))) return;
			try {
				await misskeyApi('i/registry/set', {
					scope: PROFILE_SYNC_SCOPE,
					key: registryKey(link.profileId),
					value: {
						schemaVersion: 2,
						profileDocument: stripNonPortableValues(localDocument, documents.manifest),
					} satisfies RemoteProfileReplica,
					expectedRevision: remoteExists ? remoteRevision : null,
				}, token);
				return;
			} catch (err) {
				if ((err as { code?: string }).code === 'REGISTRY_CONFLICT') continue;
				throw err;
			}
		}

		const merge = mergeProfileDocuments(localDocument, remoteDocument, documents.manifest);
		const baseTokenCleared = clearOpenaiTokenWhenEndpointChanged(localDocument, merge.merged);
		const overlayTokenResult = clearOpenaiOverlayTokensWhenEndpointChanged(localDocument, merge.merged, documents.overlays);
		if (baseTokenCleared || overlayTokenResult.changed) {
			merge.localChanged = true;
		}

		if (merge.localChanged) {
			const nextDocuments = {
				...documents,
				profileDocument: merge.merged,
				overlays: overlayTokenResult.overlays,
			};
			replacePreferenceWorkspace(
				composeLegacyPreferenceProfile(nextDocuments.profileDocument, nextDocuments.overlays, nextDocuments.manifest),
				nextDocuments,
			);
			prefer.reloadProfile();
		}

		if (!merge.remoteChanged && remoteDocument.modifiedAt === merge.merged.modifiedAt) return;

		if (!(await isActiveSyncLink(link.profileId))) return;
		try {
			await misskeyApi('i/registry/set', {
				scope: PROFILE_SYNC_SCOPE,
				key: registryKey(link.profileId),
				value: {
					schemaVersion: 2,
					profileDocument: stripNonPortableValues(merge.merged, documents.manifest),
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
			try {
				await reconcileProfile(link);
				const current = await getSyncLink(link.profileId);
				if (current?.status === 'active') {
					await clearSyncError(link.profileId);
				}
			} catch (err) {
				await recordSyncError(link.profileId, err).catch(recordErr => {
					console.error('Failed to record preference profile sync error', recordErr);
				});
				throw err;
			}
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

export async function getPreferenceProfileSyncInfo(): Promise<{
	state: 'active' | 'paused' | 'unsupported' | 'detached' | 'off';
	lastError?: string;
}> {
	const documents = getPreferenceDocumentsSnapshot();
	if (documents == null) return { state: 'off' };
	const link = await getSyncLink(documents.profileDocument.id);
	return {
		state: link?.status ?? 'off',
		lastError: link?.lastError,
	};
}

export async function pausePreferenceProfileSync(): Promise<void> {
	const documents = getPreferenceDocumentsSnapshot();
	if (documents == null) return;
	const existing = await getSyncLink(documents.profileDocument.id);
	if (existing == null || existing.status !== 'active') return;
	await putSyncLink({
		...existing,
		status: 'paused',
		updatedAt: Date.now(),
	});
}

export async function setPreferenceProfileSyncEnabled(enabled: boolean): Promise<'active' | 'paused' | 'unsupported' | 'detached'> {
	if ($i == null) throw new Error('signed out');
	const documents = getPreferenceDocumentsSnapshot();
	if (documents == null) throw new Error('preference workspace is not ready');

	const existing = await getSyncLink(documents.profileDocument.id);
	const currentOwner = {
		host,
		accountId: $i.id,
	};
	const existingOwnerUsable = existing != null && getOwnerToken(existing.owner) != null;
	const owner = existing != null && existingOwnerUsable ? existing.owner : currentOwner;
	const ownerChanged = existing != null && (
		existing.owner.host !== owner.host || existing.owner.accountId !== owner.accountId
	);
	const token = getOwnerToken(owner);
	const link: ClientStorageSyncLink = {
		schemaVersion: 2,
		profileId: documents.profileDocument.id,
		owner,
		registry: {
			scope: PROFILE_SYNC_SCOPE,
			key: registryKey(documents.profileDocument.id),
		},
		capability: ownerChanged ? 'unknown' : existing?.capability ?? 'unknown',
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
