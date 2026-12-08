/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { CLIENT_STORAGE_STORES } from '@@/js/client-storage.js';
import type {
	ClientStoragePreferenceOverlayDocument,
	ClientStoragePreferenceProfileDocument,
	ClientStoragePreferenceSlot,
	ClientStorageSyncManifest,
	ClientStorageValueEntry,
} from '@@/js/client-storage.js';
import type { PreferencesProfile, PossiblyNonNormalizedPreferencesProfile } from '@/preferences/manager.js';
import { openClientStorageDb } from '@/client-storage/db.js';
import { miLocalStorage } from '@/local-storage.js';
import { TypedBroadcastChannel as BroadcastChannel } from '@/utility/typed-broadcast-channel.js';
import { deepEqual } from '@/utility/deep-equal.js';
import { legacyLogicalClock, nextLogicalClock } from '@/utility/logical-clock.js';
import { isIdbAvailable } from '@/utility/idb-proxy.js';

const PREFERENCE_WORKSPACE_KEY = 'preferenceWorkspace';
const preferenceChannel = new BroadcastChannel<{
	type: 'replace';
	profile: PossiblyNonNormalizedPreferencesProfile;
	documents?: PreferenceDocuments;
}>('client-storage-preferences');

export type PreferenceDocuments = {
	profileDocument: ClientStoragePreferenceProfileDocument;
	overlays: ClientStoragePreferenceOverlayDocument[];
	manifest: ClientStorageSyncManifest;
};

let hydrated = false;
let currentProfile: PossiblyNonNormalizedPreferencesProfile | null = null;
let currentDocuments: PreferenceDocuments | null = null;
let persistDirty = false;
let preferenceWriteQueue: Promise<void> = Promise.resolve();

function clone<T>(value: T): T {
	return value == null ? value : JSON.parse(JSON.stringify(value));
}

function normalizeSlot(slot: ClientStoragePreferenceSlot | undefined): Required<ClientStoragePreferenceSlot> {
	return {
		server: slot?.server ?? null,
		account: slot?.account ?? null,
		device: slot?.device ?? null,
	};
}

function isBaseSlot(slot: ClientStoragePreferenceSlot | undefined): boolean {
	const normalized = normalizeSlot(slot);
	return normalized.server == null && normalized.account == null && normalized.device == null;
}

export function serializePreferenceSlot(slot: ClientStoragePreferenceSlot | undefined): string {
	return JSON.stringify(normalizeSlot(slot));
}

export function serializeSyncSubject(key: string, slot: ClientStoragePreferenceSlot | undefined): string {
	return JSON.stringify({
		key,
		slot: normalizeSlot(slot),
	});
}

function overlayKey(slot: ClientStoragePreferenceSlot | undefined): string {
	return `slot:${serializePreferenceSlot(slot)}`;
}

type PreferenceValueScrubOptions = {
	account?: {
		server: string;
		id: string;
	};
	fallbackSlot?: ClientStoragePreferenceSlot;
	fallbackKeys?: readonly string[];
};

function sameSlot(a: ClientStoragePreferenceSlot | undefined, b: ClientStoragePreferenceSlot | undefined): boolean {
	const left = normalizeSlot(a);
	const right = normalizeSlot(b);
	return left.server === right.server && left.account === right.account && left.device === right.device;
}

function shouldScrubSlot(slot: ClientStoragePreferenceSlot | undefined, options: PreferenceValueScrubOptions | undefined, key: string): boolean {
	if (options == null) return true;
	if (options.account != null) {
		const normalized = normalizeSlot(slot);
		if (normalized.server === options.account.server && normalized.account === options.account.id) return true;
	}
	if (options.fallbackKeys != null && !options.fallbackKeys.includes(key)) return false;
	return options.fallbackSlot != null && sameSlot(slot, options.fallbackSlot);
}

function includesDeepValue(values: unknown[], expected: unknown): boolean {
	return values.some(value => deepEqual(value as any, expected as any));
}

function resolveItemAdditions(
	previousEntry: ClientStorageValueEntry | undefined,
	value: unknown,
	updatedAt: number,
	clock: ClientStorageValueEntry['clock'],
): ClientStorageValueEntry['itemAdditions'] {
	if (!Array.isArray(value)) return undefined;

	const additions = (previousEntry?.itemAdditions ?? [])
		.filter(addition => includesDeepValue(value, addition.value))
		.map(addition => clone(addition));

	if (previousEntry != null && !deepEqual(previousEntry.value as any, value as any)) {
		const previousItems = Array.isArray(previousEntry.value) ? previousEntry.value : [];
		for (const item of value) {
			if (includesDeepValue(previousItems, item)) continue;
			const existing = additions.find(addition => deepEqual(addition.value as any, item as any));
			if (existing != null) {
				existing.updatedAt = updatedAt;
				existing.clock = clock == null ? undefined : clone(clock);
			} else {
				additions.push({
					value: clone(item),
					updatedAt,
					...(clock == null ? {} : { clock: clone(clock) }),
				});
			}
		}
	}

	return additions.length === 0 ? undefined : additions;
}

function resolveItemTombstones(
	previousEntry: ClientStorageValueEntry | undefined,
	value: unknown,
	updatedAt: number,
	clock: ClientStorageValueEntry['clock'],
): ClientStorageValueEntry['itemTombstones'] {
	if (!Array.isArray(value)) return undefined;

	const tombstones = (previousEntry?.itemTombstones ?? [])
		.filter(tombstone => !includesDeepValue(value, tombstone.value))
		.map(tombstone => clone(tombstone));

	if (Array.isArray(previousEntry?.value) && !deepEqual(previousEntry.value as any, value as any)) {
		for (const previousItem of previousEntry.value) {
			if (includesDeepValue(value, previousItem)) continue;
			if (tombstones.some(tombstone => deepEqual(tombstone.value as any, previousItem as any))) continue;
			tombstones.push({
				value: clone(previousItem),
				updatedAt,
				...(clock == null ? {} : { clock: clone(clock) }),
			});
		}
	}

	return tombstones.length === 0 ? undefined : tombstones;
}

function makeEntry(
	value: unknown,
	updatedAt: number,
	clock: ClientStorageValueEntry['clock'],
	itemTombstones?: ClientStorageValueEntry['itemTombstones'],
	itemAdditions?: ClientStorageValueEntry['itemAdditions'],
): ClientStorageValueEntry {
	return {
		value: clone(value),
		updatedAt,
		...(clock == null ? {} : { clock: clone(clock) }),
		...(itemAdditions != null ? { itemAdditions } : {}),
		...(itemTombstones != null ? { itemTombstones } : {}),
	};
}

function findPreviousEntry(
	previousDocuments: PreferenceDocuments | null | undefined,
	key: string,
	slot: ClientStoragePreferenceSlot,
): ClientStorageValueEntry | undefined {
	if (previousDocuments == null) return undefined;
	if (isBaseSlot(slot)) {
		return previousDocuments.profileDocument.baseValues[key];
	}
	const normalized = normalizeSlot(slot);
	const overlay = previousDocuments.overlays.find(candidate => {
		const candidateSlot = normalizeSlot(candidate.slot);
		return candidateSlot.server === normalized.server &&
			candidateSlot.account === normalized.account &&
			candidateSlot.device === normalized.device;
	});
	return overlay?.values[key];
}

function sameSyncPolicies(
	a: ClientStorageSyncManifest['policies'],
	b: ClientStorageSyncManifest['policies'] | undefined,
): boolean {
	if (b == null) return false;
	const aKeys = Object.keys(a);
	const bKeys = Object.keys(b);
	return aKeys.length === bKeys.length && aKeys.every(key => a[key]?.enabled === b[key]?.enabled);
}

export function splitLegacyPreferenceProfile(
	profile: PossiblyNonNormalizedPreferencesProfile,
	previousDocuments?: PreferenceDocuments | null,
): PreferenceDocuments {
	const modifiedAt = profile.modifiedAt || Date.now();
	const profileDocument: ClientStoragePreferenceProfileDocument = {
		schemaVersion: 2,
		id: profile.id,
		name: profile.name,
		version: profile.version,
		modifiedAt,
		baseValues: Object.create(null),
	};
	const overlays = new Map<string, ClientStoragePreferenceOverlayDocument>();
	const manifest: ClientStorageSyncManifest = {
		schemaVersion: 2,
		profileId: profile.id,
		policies: Object.create(null),
		updatedAt: modifiedAt,
	};

	for (const [key, records] of Object.entries(profile.preferences ?? {})) {
		if (!Array.isArray(records)) continue;
		for (const record of records) {
			if (!Array.isArray(record)) continue;
			const [slot, value, meta] = record;
			const normalizedSlot = normalizeSlot(slot as ClientStoragePreferenceSlot | undefined);
			if (meta != null && typeof meta === 'object' && (meta as { sync?: boolean }).sync === true) {
				manifest.policies[serializeSyncSubject(key, normalizedSlot)] = {
					enabled: true,
					updatedAt: modifiedAt,
				};
			}

			const previousEntry = findPreviousEntry(previousDocuments, key, normalizedSlot);
			const valueUnchanged = previousEntry != null && deepEqual(previousEntry.value as any, value as any);
			const entryUpdatedAt = valueUnchanged ? previousEntry.updatedAt : modifiedAt;
			const previousClock = previousEntry == null
				? undefined
				: previousEntry.clock ?? legacyLogicalClock(previousEntry.updatedAt);
			const entryClock = valueUnchanged
				? previousEntry.clock
				: previousEntry == null
					? legacyLogicalClock(entryUpdatedAt)
					: nextLogicalClock(previousClock, entryUpdatedAt);
			const itemTombstones = resolveItemTombstones(previousEntry, value, entryUpdatedAt, entryClock);
			const itemAdditions = resolveItemAdditions(previousEntry, value, entryUpdatedAt, entryClock);

			if (isBaseSlot(normalizedSlot)) {
				profileDocument.baseValues[key] = makeEntry(value, entryUpdatedAt, entryClock, itemTombstones, itemAdditions);
			} else {
				const keyForOverlay = overlayKey(normalizedSlot);
				const overlay = overlays.get(keyForOverlay) ?? {
					schemaVersion: 2 as const,
					key: keyForOverlay,
					slot: normalizedSlot,
					values: Object.create(null),
					updatedAt: modifiedAt,
				};
				overlay.values[key] = makeEntry(value, entryUpdatedAt, entryClock, itemTombstones, itemAdditions);
				overlay.updatedAt = Math.max(overlay.updatedAt, entryUpdatedAt);
				overlays.set(keyForOverlay, overlay);
			}
		}
	}

	const previousManifest = previousDocuments?.manifest;
	if (previousManifest != null && sameSyncPolicies(manifest.policies, previousManifest.policies)) {
		manifest.updatedAt = previousManifest.updatedAt;
		if (previousManifest.clock != null) {
			manifest.clock = clone(previousManifest.clock);
		}
	} else if (previousManifest != null) {
		const previousClock = previousManifest.clock ?? legacyLogicalClock(previousManifest.updatedAt);
		manifest.clock = nextLogicalClock(previousClock, modifiedAt);
	} else {
		manifest.clock = legacyLogicalClock(manifest.updatedAt);
	}

	return {
		profileDocument,
		overlays: [...overlays.values()].sort((a, b) => a.key.localeCompare(b.key)),
		manifest,
	};
}

export function composeLegacyPreferenceProfile(
	profileDocument: ClientStoragePreferenceProfileDocument,
	overlays: ClientStoragePreferenceOverlayDocument[],
	manifest: ClientStorageSyncManifest | undefined,
): PossiblyNonNormalizedPreferencesProfile {
	const preferences: Record<string, [ClientStoragePreferenceSlot, unknown, { sync?: boolean }][] > = Object.create(null);

	function pushValue(key: string, slot: ClientStoragePreferenceSlot, entry: ClientStorageValueEntry): void {
		if (entry.tombstone === true) return;
		const subject = serializeSyncSubject(key, slot);
		const sync = manifest?.policies[subject]?.enabled === true;
		preferences[key] ??= [];
		preferences[key].push([
			normalizeSlot(slot),
			clone(entry.value),
			sync ? { sync: true } : {},
		]);
	}

	for (const [key, entry] of Object.entries(profileDocument.baseValues)) {
		pushValue(key, {}, entry);
	}
	for (const overlay of [...overlays].sort((a, b) => a.key.localeCompare(b.key))) {
		for (const [key, entry] of Object.entries(overlay.values)) {
			pushValue(key, overlay.slot, entry);
		}
	}

	return {
		id: profileDocument.id,
		version: profileDocument.version,
		type: 'main',
		modifiedAt: profileDocument.modifiedAt,
		name: profileDocument.name,
		preferences,
	};
}

function readLegacyMirror(): PossiblyNonNormalizedPreferencesProfile | null {
	const raw = miLocalStorage.getItem('preferences');
	if (raw == null) return null;
	try {
		const parsed = JSON.parse(raw);
		if (parsed == null || typeof parsed !== 'object' || typeof parsed.id !== 'string') return null;
		return parsed as PossiblyNonNormalizedPreferencesProfile;
	} catch {
		return null;
	}
}

function writeLegacyMirror(profile: PossiblyNonNormalizedPreferencesProfile): void {
	try {
		miLocalStorage.setItem('preferences', JSON.stringify(profile));
	} catch (err) {
		console.error('Failed to mirror preferences into legacy localStorage', err);
	}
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

async function writeWorkspace(
	profile: PossiblyNonNormalizedPreferencesProfile,
	documents: PreferenceDocuments | null,
): Promise<void> {
	const split = documents ?? splitLegacyPreferenceProfile(profile, null);
	const db = await openClientStorageDb();
	const transaction = db.transaction([
		CLIENT_STORAGE_STORES.meta,
		CLIENT_STORAGE_STORES.preferenceProfiles,
		CLIENT_STORAGE_STORES.preferenceOverlays,
		CLIENT_STORAGE_STORES.syncManifests,
	], 'readwrite');

	transaction.objectStore(CLIENT_STORAGE_STORES.preferenceProfiles).put(split.profileDocument);
	const overlaysStore = transaction.objectStore(CLIENT_STORAGE_STORES.preferenceOverlays);
	overlaysStore.clear();
	for (const overlay of split.overlays) {
		overlaysStore.put(overlay);
	}
	transaction.objectStore(CLIENT_STORAGE_STORES.syncManifests).put(split.manifest);
	transaction.objectStore(CLIENT_STORAGE_STORES.meta).put({
		key: PREFERENCE_WORKSPACE_KEY,
		value: {
			version: 2,
			activeProfileId: split.profileDocument.id,
			updatedAt: Date.now(),
		},
	});
	await transactionDone(transaction);
	if (currentDocuments == null) {
		currentDocuments = clone(split);
	}
}

function scrubLegacyPreferenceMirror(keys: string[], options?: PreferenceValueScrubOptions): void {
	const profile = miLocalStorage.getItemAsJson('preferences') as PossiblyNonNormalizedPreferencesProfile | undefined;
	if (profile?.preferences == null || typeof profile.preferences !== 'object') return;

	let changed = false;
	const preferences = profile.preferences as Record<string, unknown>;
	for (const key of keys) {
		const records = preferences[key];
		if (!Array.isArray(records)) continue;
		const remaining = records.filter(record => !Array.isArray(record) || !shouldScrubSlot(record[0] as ClientStoragePreferenceSlot | undefined, options, key));
		if (remaining.length === records.length) continue;
		changed = true;
		if (remaining.length === 0) {
			delete preferences[key];
		} else {
			preferences[key] = remaining;
		}
	}

	if (changed) {
		miLocalStorage.setItem('preferences', JSON.stringify(profile));
	}
}

export async function scrubPreferenceValues(keys: string[], options?: PreferenceValueScrubOptions): Promise<void> {
	scrubLegacyPreferenceMirror(keys, options);
	if (!isIdbAvailable()) return;

	await enqueuePreferenceWrite(async () => {
		const db = await openClientStorageDb();
		const transaction = db.transaction([
			CLIENT_STORAGE_STORES.preferenceProfiles,
			CLIENT_STORAGE_STORES.preferenceOverlays,
		], 'readwrite');
		const profileStore = transaction.objectStore(CLIENT_STORAGE_STORES.preferenceProfiles);
		const overlayStore = transaction.objectStore(CLIENT_STORAGE_STORES.preferenceOverlays);
		const [profiles, overlays] = await Promise.all([
			requestToPromise<ClientStoragePreferenceProfileDocument[]>(profileStore.getAll()),
			requestToPromise<ClientStoragePreferenceOverlayDocument[]>(overlayStore.getAll()),
		]);
		const updatedAt = Date.now();

		const scrubBaseKeys = new Set(keys.filter(key => shouldScrubSlot({}, options, key)));
		for (const profile of profiles) {
			let changed = false;
			for (const key of scrubBaseKeys) {
				if (!(key in profile.baseValues)) continue;
				delete profile.baseValues[key];
				changed = true;
			}
			if (!changed) continue;
			profile.modifiedAt = updatedAt;
			profileStore.put(profile);
		}

		for (const overlay of overlays) {
			let changed = false;
			const overlayKeys = keys.filter(key => shouldScrubSlot(overlay.slot, options, key));
			for (const key of overlayKeys) {
				if (!(key in overlay.values)) continue;
				delete overlay.values[key];
				changed = true;
			}
			if (!changed) continue;
			overlay.updatedAt = updatedAt;
			overlayStore.put(overlay);
		}

		await transactionDone(transaction);

		if (currentProfile?.preferences != null) {
			for (const key of keys) {
				const records = (currentProfile.preferences as Record<string, unknown>)[key];
				if (!Array.isArray(records)) continue;
				const remaining = records.filter(record => !Array.isArray(record) || !shouldScrubSlot(record[0] as ClientStoragePreferenceSlot | undefined, options, key));
				if (remaining.length === 0) {
					delete (currentProfile.preferences as Record<string, unknown>)[key];
				} else if (remaining.length !== records.length) {
					(currentProfile.preferences as Record<string, unknown>)[key] = remaining;
				}
			}
			writeLegacyMirror(currentProfile);
		}
		if (currentDocuments != null) {
			if (scrubBaseKeys.size > 0) {
				for (const key of scrubBaseKeys) {
					delete currentDocuments.profileDocument.baseValues[key];
				}
				currentDocuments.profileDocument.modifiedAt = updatedAt;
			}
			for (const overlay of currentDocuments.overlays) {
				const overlayKeys = keys.filter(key => shouldScrubSlot(overlay.slot, options, key));
				for (const key of overlayKeys) {
					delete overlay.values[key];
				}
				if (overlayKeys.length > 0) overlay.updatedAt = updatedAt;
			}
		}
	});
}

function enqueuePreferenceWrite<T>(task: () => Promise<T>): Promise<T> {
	const result = preferenceWriteQueue.then(task);
	preferenceWriteQueue = result.then(() => {}, () => {});
	return result;
}

function schedulePersist(): void {
	if (currentProfile == null) return;

	persistDirty = true;
	void enqueuePreferenceWrite(async () => {
		if (!persistDirty || currentProfile == null) return;
		persistDirty = false;
		const snapshot = clone(currentProfile);
		const documentsSnapshot = clone(currentDocuments);
		await writeWorkspace(snapshot, documentsSnapshot);
	}).catch(err => {
		console.error('Failed to persist preference workspace', err);
	});
}

async function readWorkspace(profileId: string): Promise<{
	profile: PossiblyNonNormalizedPreferencesProfile;
	documents: PreferenceDocuments;
} | null> {
	const db = await openClientStorageDb();
	const transaction = db.transaction([
		CLIENT_STORAGE_STORES.preferenceProfiles,
		CLIENT_STORAGE_STORES.preferenceOverlays,
		CLIENT_STORAGE_STORES.syncManifests,
	], 'readonly');
	const [profileDocument, overlays, manifest] = await Promise.all([
		requestToPromise<ClientStoragePreferenceProfileDocument | undefined>(
			transaction.objectStore(CLIENT_STORAGE_STORES.preferenceProfiles).get(profileId),
		),
		requestToPromise<ClientStoragePreferenceOverlayDocument[]>(
			transaction.objectStore(CLIENT_STORAGE_STORES.preferenceOverlays).getAll(),
		),
		requestToPromise<ClientStorageSyncManifest | undefined>(
			transaction.objectStore(CLIENT_STORAGE_STORES.syncManifests).get(profileId),
		),
	]);

	if (profileDocument == null) return null;
	return {
		profile: composeLegacyPreferenceProfile(profileDocument, overlays, manifest),
		documents: {
			profileDocument,
			overlays,
			manifest: manifest ?? {
				schemaVersion: 2,
				profileId,
				policies: Object.create(null),
				updatedAt: profileDocument.modifiedAt,
			},
		},
	};
}

async function readWorkspaceMeta(): Promise<{ activeProfileId?: string } | null> {
	const db = await openClientStorageDb();
	const transaction = db.transaction(CLIENT_STORAGE_STORES.meta, 'readonly');
	const record = await requestToPromise<{ key: string; value?: { activeProfileId?: string } } | undefined>(
		transaction.objectStore(CLIENT_STORAGE_STORES.meta).get(PREFERENCE_WORKSPACE_KEY),
	);
	return record?.value ?? null;
}

export async function hydratePreferenceWorkspace(): Promise<void> {
	const legacy = readLegacyMirror();
	const workspaceMeta = await readWorkspaceMeta();
	const storedWorkspace = workspaceMeta?.activeProfileId != null
		? await readWorkspace(workspaceMeta.activeProfileId)
		: null;
	let canonical = storedWorkspace?.profile ?? null;
	currentDocuments = storedWorkspace?.documents ?? null;

	if (legacy != null && (canonical == null || (legacy.modifiedAt ?? 0) > (canonical.modifiedAt ?? 0))) {
		canonical = legacy;
		currentDocuments = null;
	}

	currentProfile = canonical == null ? null : clone(canonical);
	hydrated = true;

	if (currentProfile != null) {
		schedulePersist();
	}
}

export function isPreferenceWorkspaceHydrated(): boolean {
	return hydrated;
}

export function getPreferenceProfileSnapshot(): PossiblyNonNormalizedPreferencesProfile | null {
	return currentProfile == null ? null : clone(currentProfile);
}

export function getPreferenceDocumentsSnapshot(): PreferenceDocuments | null {
	return currentDocuments == null ? null : clone(currentDocuments);
}

export function replacePreferenceWorkspace(
	profile: PossiblyNonNormalizedPreferencesProfile,
	documents: PreferenceDocuments,
	options: { mergeOverlays?: boolean } = {},
): void {
	let nextDocuments = clone(documents);
	if (options.mergeOverlays === true && currentDocuments != null) {
		const overlays = new Map(currentDocuments.overlays.map(overlay => [overlay.key, clone(overlay)]));
		for (const overlay of nextDocuments.overlays) {
			overlays.set(overlay.key, clone(overlay));
		}
		nextDocuments = {
			...nextDocuments,
			overlays: [...overlays.values()].sort((a, b) => a.key.localeCompare(b.key)),
		};
	}
	currentProfile = {
		...composeLegacyPreferenceProfile(nextDocuments.profileDocument, nextDocuments.overlays, nextDocuments.manifest),
		type: profile.type,
	};
	currentDocuments = nextDocuments;
	writeLegacyMirror(currentProfile);
	preferenceChannel.postMessage({
		type: 'replace',
		profile: currentProfile,
		documents: clone(currentDocuments),
	});
	schedulePersist();
}

export function savePreferenceProfileSnapshot(profile: PossiblyNonNormalizedPreferencesProfile): void {
	currentProfile = clone(profile);
	currentDocuments = splitLegacyPreferenceProfile(currentProfile, currentDocuments);
	writeLegacyMirror(currentProfile);
	preferenceChannel.postMessage({
		type: 'replace',
		profile: currentProfile,
		documents: clone(currentDocuments),
	});
	schedulePersist();
}

preferenceChannel.addEventListener('message', event => {
	const message = event.data;
	if (message.type !== 'replace') return;
	currentProfile = clone(message.profile);
	currentDocuments = message.documents == null ? null : clone(message.documents);
	hydrated = true;
});
