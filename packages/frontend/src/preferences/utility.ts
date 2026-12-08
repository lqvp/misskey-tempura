/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, ref, watch } from 'vue';
import { getInitialPrefValue } from './manager.js';
import type { PreferencesProfile } from './manager.js';
import type { MenuItem } from '@/types/menu.js';
import { copyToClipboard } from '@/utility/copy-to-clipboard.js';
import { i18n } from '@/i18n.js';
import { miLocalStorage } from '@/local-storage.js';
import { prefer } from '@/preferences.js';
import * as os from '@/os.js';
import { store } from '@/store.js';
import { $i } from '@/i.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { unisonReload } from '@/utility/unison-reload.js';
import { getPreferenceProfileSyncInfo, pausePreferenceProfileSync, setPreferenceProfileSyncEnabled } from '@/preferences/profile-sync.js';
import {
	composeLegacyPreferenceProfile,
	getPreferenceDocumentsSnapshot,
	isPreferenceWorkspaceHydrated,
	replacePreferenceWorkspace,
	scrubPreferenceValues,
	splitLegacyPreferenceProfile,
} from '@/client-storage/preferences.js';
import type { PreferenceDocuments } from '@/client-storage/preferences.js';
import { genId, timeFromId } from '@/utility/id.js';
import { dateTimeFormat } from '@/utility/intl-const.js';
import { LOCAL_ONLY_PREFERENCE_KEYS } from '@@/js/client-storage.js';
import { host } from '@@/js/config.js';
import { sameOpenaiBaseUrl } from '@/utility/tempura-script/llm/endpoint.js';
import { portableDocumentsForOwner, portableProfileForOwner } from '@/preferences/portable.js';
import { legacyLogicalClock, logicalClockCovers, mergeLogicalClocks, nextLogicalClock } from '@/utility/logical-clock.js';
import type { ClientStorageLogicalClock, ClientStoragePreferenceSlot, ClientStorageValueEntry } from '@@/js/client-storage.js';

function canAutoBackup() {
	return prefer.profile.name != null && prefer.profile.name.trim() !== '';
}

export async function scrubAccountLlmCredentialPreferences(accountHost: string, accountId: string, opts?: {
	includeInheritedToken?: boolean;
}): Promise<void> {
	const account = { server: accountHost, id: accountId };
	await scrubPreferenceValues(['openaiToken', 'openaiBaseUrl'], {
		account,
		fallbackKeys: ['openaiToken'],
		...(opts?.includeInheritedToken === true ? {
			fallbackSlot: JSON.parse(JSON.stringify(prefer.getMatchedRecordOf('openaiToken')[0])),
		} : {}),
	});
	prefer.reloadProfile();
}

type PreferenceBundle = {
	schemaVersion: 2;
	type: 'misskey-preference-profile-bundle';
	exportedAt: number;
	profile: PreferencesProfile;
	documents?: PreferenceDocuments;
};

type CloudBackupReference = {
	id: string;
	name: string;
	version: 1 | 2;
};

const V2_BACKUP_SCOPE = ['client', 'preferences', 'v2', 'backups'];
const LEGACY_BACKUP_SCOPE = ['client', 'preferences', 'backups'];

function clone<T>(value: T): T {
	return JSON.parse(JSON.stringify(value));
}

function backupKey(profileId: string, documentKind: 'profile' | 'overlays' | 'manifest'): string {
	return `${profileId}.${documentKind}`;
}

function backupGenerationKey(profileId: string, generation: string, documentKind: 'profile' | 'overlays' | 'manifest'): string {
	return `${profileId}.generation.${generation}.${documentKind}`;
}

function backupPointerKey(profileId: string): string {
	return `${profileId}.current`;
}

function parseGenerationBackupId(id: string): { profileId: string; generation: string } | null {
	if (!id.startsWith('v2-generation:')) return null;
	const rest = id.slice('v2-generation:'.length);
	const separator = rest.lastIndexOf(':');
	if (separator <= 0 || separator === rest.length - 1) return null;
	return {
		profileId: rest.slice(0, separator),
		generation: rest.slice(separator + 1),
	};
}

function parseGenerationDocumentKey(key: string): { profileId: string; generation: string; kind: 'profile' | 'overlays' | 'manifest' } | null {
	for (const kind of ['profile', 'overlays', 'manifest'] as const) {
		const suffix = `.${kind}`;
		if (!key.endsWith(suffix)) continue;
		const stem = key.slice(0, -suffix.length);
		const separator = stem.lastIndexOf('.');
		if (separator <= 0 || separator === stem.length - 1) continue;
		const profileWithGenerationMarker = stem.slice(0, separator);
		if (!profileWithGenerationMarker.endsWith('.generation')) continue;
		return {
			profileId: profileWithGenerationMarker.slice(0, -'.generation'.length),
			generation: stem.slice(separator + 1),
			kind,
		};
	}
	return null;
}

function reidentifyDocuments(documents: PreferenceDocuments, profileId: string): PreferenceDocuments {
	return {
		profileDocument: {
			...clone(documents.profileDocument),
			id: profileId,
		},
		overlays: clone(documents.overlays),
		manifest: {
			...clone(documents.manifest),
			profileId,
		},
	};
}

function documentsFromProfile(profile: PreferencesProfile): PreferenceDocuments {
	return splitLegacyPreferenceProfile(profile);
}

function stripLocalOnlyDocuments(documents: PreferenceDocuments): PreferenceDocuments {
	return {
		...clone(documents),
		profileDocument: {
			...clone(documents.profileDocument),
			baseValues: Object.fromEntries(
				Object.entries(documents.profileDocument.baseValues).filter(([key]) => !LOCAL_ONLY_PREFERENCE_KEYS.has(key)),
			),
		},
		overlays: documents.overlays.map(overlay => ({
			...clone(overlay),
			values: Object.fromEntries(
				Object.entries(overlay.values).filter(([key]) => !LOCAL_ONLY_PREFERENCE_KEYS.has(key)),
			),
		})),
	};
}

function stripLocalOnlyProfile(profile: PreferencesProfile): PreferencesProfile {
	const copy = clone(profile);
	for (const key of LOCAL_ONLY_PREFERENCE_KEYS) {
		delete (copy.preferences as Record<string, unknown>)[key];
	}
	return copy;
}

function currentPortableOwner(): { host: string; accountId: string } {
	return {
		host,
		accountId: $i?.id ?? '',
	};
}

function touchDocuments(documents: PreferenceDocuments, updatedAt = Date.now()): PreferenceDocuments {
	const touchEntry = (entry: ClientStorageValueEntry): ClientStorageValueEntry => ({
		...clone(entry),
		updatedAt,
		clock: entry.clock ?? legacyLogicalClock(entry.updatedAt),
	});
	return {
		profileDocument: {
			...clone(documents.profileDocument),
			modifiedAt: updatedAt,
			baseValues: Object.fromEntries(
				Object.entries(documents.profileDocument.baseValues).map(([key, entry]) => [key, touchEntry(entry)]),
			),
		},
		overlays: documents.overlays.map(overlay => ({
			...clone(overlay),
			updatedAt,
			values: Object.fromEntries(
				Object.entries(overlay.values).map(([key, entry]) => [key, touchEntry(entry)]),
			),
		})),
		manifest: {
			...clone(documents.manifest),
			updatedAt,
		},
	};
}

function reclockRestoredEntry(entry: ClientStorageValueEntry, previous: ClientStorageValueEntry | undefined, updatedAt: number): ClientStorageValueEntry {
	let causalClock = entry.clock ?? legacyLogicalClock(entry.updatedAt);
	if (previous != null) {
		causalClock = mergeLogicalClocks(
			causalClock,
			previous.clock ?? legacyLogicalClock(previous.updatedAt),
			entry.updatedAt,
			previous.updatedAt,
		);
	}
	const reclockItem = (item: { value: unknown; updatedAt: number; clock?: ClientStorageLogicalClock }) => ({
		value: clone(item.value),
		updatedAt,
		clock: nextLogicalClock(causalClock, updatedAt),
	});
	const itemTombstones = entry.itemTombstones?.map(reclockItem);
	const itemAdditions = entry.itemAdditions?.map(reclockItem);
	return {
		value: clone(entry.value),
		updatedAt,
		clock: nextLogicalClock(causalClock, updatedAt),
		...(itemAdditions != null ? { itemAdditions } : {}),
		...(itemTombstones != null ? { itemTombstones } : {}),
	};
}

export function rebaseRestoredDocuments(current: PreferenceDocuments | null, imported: PreferenceDocuments, updatedAt = Date.now()): PreferenceDocuments {
	const currentOverlays = new Map((current?.overlays ?? []).map(overlay => [overlay.key, overlay]));
	let manifestClock = imported.manifest.clock ?? legacyLogicalClock(imported.manifest.updatedAt);
	if (current?.manifest != null) {
		manifestClock = mergeLogicalClocks(
			manifestClock,
			current.manifest.clock ?? legacyLogicalClock(current.manifest.updatedAt),
			imported.manifest.updatedAt,
			current.manifest.updatedAt,
		);
	}
	return {
		profileDocument: {
			...clone(imported.profileDocument),
			modifiedAt: updatedAt,
			baseValues: Object.fromEntries(
				Object.entries(imported.profileDocument.baseValues).map(([key, entry]) => [
					key,
					reclockRestoredEntry(entry, current?.profileDocument.baseValues[key], updatedAt),
				]),
			),
		},
		overlays: imported.overlays.map(overlay => {
			const currentOverlay = currentOverlays.get(overlay.key);
			return {
				...clone(overlay),
				updatedAt,
				values: Object.fromEntries(
					Object.entries(overlay.values).map(([key, entry]) => [
						key,
						reclockRestoredEntry(entry, currentOverlay?.values[key], updatedAt),
					]),
				),
			};
		}),
		manifest: {
			...clone(imported.manifest),
			updatedAt,
			clock: nextLogicalClock(manifestClock, updatedAt),
		},
	};
}

function isPreferenceBundle(value: unknown): value is PreferenceBundle {
	if (value == null || typeof value !== 'object') return false;
	const candidate = value as Partial<PreferenceBundle>;
	return candidate.schemaVersion === 2 && candidate.type === 'misskey-preference-profile-bundle' && candidate.profile != null;
}

function workspaceFromImported(value: unknown, preserveProfileId: boolean): {
	profile: PreferencesProfile;
	documents: PreferenceDocuments;
} {
	const sourceProfile = isPreferenceBundle(value) ? value.profile : value as PreferencesProfile;
	if (sourceProfile == null || typeof sourceProfile !== 'object' || sourceProfile.preferences == null) {
		throw new Error('invalid preference profile');
	}

	let documents = isPreferenceBundle(value) && value.documents != null
		? clone(value.documents)
		: documentsFromProfile(sourceProfile);
	const profileId = preserveProfileId ? documents.profileDocument.id : genId();
	documents = touchDocuments(stripLocalOnlyDocuments(reidentifyDocuments(documents, profileId)));
	const profile = composeLegacyPreferenceProfile(documents.profileDocument, documents.overlays, documents.manifest) as PreferencesProfile;
	return { profile, documents };
}

type RequiredPreferenceSlot = Required<ClientStoragePreferenceSlot>;

function normalizePreferenceSlot(slot: ClientStoragePreferenceSlot | undefined): RequiredPreferenceSlot {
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
	documents: PreferenceDocuments,
	key: string,
	slot: ClientStoragePreferenceSlot | undefined,
	matcher: (overlaySlot: ClientStoragePreferenceSlot, slot: RequiredPreferenceSlot) => boolean,
) {
	const normalized = normalizePreferenceSlot(slot);
	const overlay = documents.overlays.find(candidate => matcher(candidate.slot, normalized));
	return overlay?.values[key];
}

function effectiveOpenaiBaseUrl(
	documents: PreferenceDocuments,
	slot: ClientStoragePreferenceSlot | undefined,
): unknown {
	const normalized = normalizePreferenceSlot(slot);
	if (normalized.account != null) {
		const accountValue = overlayEntry(documents, 'openaiBaseUrl', slot, (overlaySlot, target) =>
			samePreferenceSlot(overlaySlot, {
				server: target.server,
				account: target.account,
				device: target.device,
			}),
		);
		if (accountValue != null) return accountValue.value;
	}
	if (normalized.server != null) {
		const serverValue = overlayEntry(documents, 'openaiBaseUrl', slot, (overlaySlot, target) =>
			samePreferenceSlot(overlaySlot, {
				server: target.server,
				account: null,
				device: null,
			}),
		);
		if (serverValue != null) return serverValue.value;
	}
	return documents.profileDocument.baseValues.openaiBaseUrl?.value ?? getInitialPrefValue('openaiBaseUrl');
}

function findInheritedOpenaiTokenSourceSlot(
	documents: PreferenceDocuments,
	slot: ClientStoragePreferenceSlot | undefined,
): ClientStoragePreferenceSlot | null {
	const normalized = normalizePreferenceSlot(slot);
	if (normalized.account != null && normalized.server != null) {
		const serverSlot = {
			server: normalized.server,
			account: null,
			device: null,
		};
		const serverToken = overlayEntry(documents, 'openaiToken', slot, (overlaySlot, target) =>
			samePreferenceSlot(overlaySlot, {
				server: target.server,
				account: null,
				device: null,
			}),
		);
		if (serverToken?.value != null) return serverSlot;
	}

	const baseToken = documents.profileDocument.baseValues.openaiToken;
	if (baseToken?.value != null) return {};
	return null;
}

function mergeOverlayDocuments(current: PreferenceDocuments, imported: PreferenceDocuments): PreferenceDocuments {
	const overlays = new Map(current.overlays.map(overlay => [overlay.key, clone(overlay)]));
	for (const overlay of imported.overlays) {
		overlays.set(overlay.key, clone(overlay));
	}
	return {
		...clone(imported),
		overlays: [...overlays.values()].sort((a, b) => a.key.localeCompare(b.key)),
	};
}

function reconcileOpenaiTokenEntries(current: PreferenceDocuments, imported: PreferenceDocuments): PreferenceDocuments {
	const merged = mergeOverlayDocuments(current, imported);
	const baseSlot = {};
	const currentBaseToken = current.profileDocument.baseValues.openaiToken;
	if (currentBaseToken != null && sameOpenaiBaseUrl(effectiveOpenaiBaseUrl(current, baseSlot), effectiveOpenaiBaseUrl(merged, baseSlot))) {
		merged.profileDocument.baseValues.openaiToken = clone(currentBaseToken);
	} else {
		merged.profileDocument.baseValues.openaiToken = {
			value: getInitialPrefValue('openaiToken'),
			updatedAt: Date.now(),
		};
	}

	const mergedBaseEndpoint = effectiveOpenaiBaseUrl(merged, baseSlot);
	for (const overlay of merged.overlays) {
		const currentOverlay = current.overlays.find(candidate => samePreferenceSlot(candidate.slot, overlay.slot));
		const currentToken = currentOverlay?.values.openaiToken;
		const currentEndpoint = effectiveOpenaiBaseUrl(current, overlay.slot);
		const mergedEndpoint = effectiveOpenaiBaseUrl(merged, overlay.slot);
		const endpointUnchanged = sameOpenaiBaseUrl(currentEndpoint, mergedEndpoint);
		const sharesBaseEndpoint = sameOpenaiBaseUrl(mergedEndpoint, mergedBaseEndpoint);
		if (currentToken != null) {
			if (endpointUnchanged) {
				overlay.values.openaiToken = clone(currentToken);
				continue;
			}
			if (currentToken.value != null) {
				overlay.values.openaiToken = {
					value: getInitialPrefValue('openaiToken'),
					updatedAt: Date.now(),
				};
				continue;
			}
		}

		const inheritedSourceSlot = findInheritedOpenaiTokenSourceSlot(current, overlay.slot);
		const inheritedEndpointMatches = inheritedSourceSlot != null && sameOpenaiBaseUrl(
			effectiveOpenaiBaseUrl(merged, inheritedSourceSlot),
			mergedEndpoint,
		);
		if (inheritedEndpointMatches) {
			delete overlay.values.openaiToken;
		} else if (inheritedSourceSlot != null || !sharesBaseEndpoint) {
			overlay.values.openaiToken = {
				value: getInitialPrefValue('openaiToken'),
				updatedAt: Date.now(),
			};
		} else {
			delete overlay.values.openaiToken;
		}
	}

	return merged;
}

function applyWorkspace(workspace: { profile: PreferencesProfile; documents: PreferenceDocuments }): void {
	if (isPreferenceWorkspaceHydrated()) {
		const currentDocuments = getPreferenceDocumentsSnapshot();
		const reconciledDocuments = currentDocuments == null
			? workspace.documents
			: reconcileOpenaiTokenEntries(currentDocuments, workspace.documents);
		const documents = rebaseRestoredDocuments(currentDocuments, reconciledDocuments);
		replacePreferenceWorkspace(workspace.profile, documents, { mergeOverlays: true });
		prefer.reloadProfile();
	} else {
		miLocalStorage.setItem('preferences', JSON.stringify(workspace.profile));
		unisonReload();
	}
}

export function getPreferencesProfileMenu(): MenuItem[] {
	const autoBackupEnabled = ref(store.s.enablePreferencesAutoCloudBackup);

	watch(autoBackupEnabled, () => {
		if (autoBackupEnabled.value) {
			if (!canAutoBackup()) {
				autoBackupEnabled.value = false;
				os.alert({
					type: 'warning',
					title: i18n.ts._preferencesBackup.youNeedToNameYourProfileToEnableAutoBackup,
				});
				return;
			}

			store.set('enablePreferencesAutoCloudBackup', true);

			cloudBackup();
		} else {
			store.set('enablePreferencesAutoCloudBackup', false);
		}
	});

	const profileSyncEnabled = ref(false);
	const profileSyncError = ref<string | null>(null);
	let profileSyncState = 'off';
	void getPreferenceProfileSyncInfo().then(info => {
		profileSyncState = info.state;
		profileSyncError.value = info.lastError ?? null;
		profileSyncEnabled.value = info.state === 'active';
	});
	const profileSyncCaption = computed(() => {
		if (profileSyncError.value == null) return null;
		return `${i18n.ts._preferencesProfile.profileSyncFailed}: ${profileSyncError.value}`;
	});

	watch(profileSyncEnabled, () => {
		const requested = profileSyncEnabled.value ? 'active' : 'paused';
		if (requested === profileSyncState) return;
		void setPreferenceProfileSyncEnabled(profileSyncEnabled.value).then(state => {
			profileSyncState = state;
			profileSyncEnabled.value = state === 'active';
			if (state === 'unsupported') {
				os.alert({
					type: 'warning',
					title: i18n.ts._preferencesProfile.profileSyncUnsupported,
				});
			} else if (state === 'detached') {
				os.alert({
					type: 'warning',
					title: i18n.ts._preferencesProfile.profileSyncDetached,
				});
			}
		}).catch(err => {
			console.error('Failed to update preference profile sync', err);
			profileSyncEnabled.value = profileSyncState === 'active';
			os.alert({
				type: 'error',
				title: i18n.ts._preferencesProfile.profileSyncFailed,
			});
		});
	});

	const menu: MenuItem[] = [{
		type: 'label',
		text: prefer.profile.name || `(${i18n.ts.noName})`,
	}, {
		text: i18n.ts.rename,
		icon: 'ti ti-pencil',
		action: () => {
			renameProfile();
		},
	}, {
		type: 'switch',
		icon: 'ti ti-cloud-up',
		text: i18n.ts._preferencesBackup.autoBackup,
		ref: autoBackupEnabled,
	}, {
		type: 'switch',
		icon: 'ti ti-refresh',
		text: i18n.ts._preferencesProfile.syncProfile,
		caption: profileSyncCaption,
		ref: profileSyncEnabled,
	}, {
		text: i18n.ts.export,
		icon: 'ti ti-download',
		action: () => {
			exportCurrentProfile();
		},
	}, {
		type: 'divider',
	}, {
		text: i18n.ts._preferencesBackup.restoreFromBackup,
		icon: 'ti ti-cloud-down',
		action: () => {
			restoreFromCloudBackup();
		},
	}, {
		text: i18n.ts.import,
		icon: 'ti ti-upload',
		action: () => {
			importProfile();
		},
	}, {
		type: 'divider',
	}, {
		type: 'link',
		text: i18n.ts._preferencesProfile.manageProfiles + '...',
		icon: 'ti ti-settings-cog',
		to: '/settings/profiles',
	}];

	if (prefer.s.devMode) {
		menu.push({
			text: 'Copy profile as text',
			icon: 'ti ti-clipboard',
			action: () => {
				copyToClipboard(JSON.stringify(prefer.profile, null, '\t'));
			},
		});
	}

	return menu;
}

async function renameProfile() {
	const { canceled, result: name } = await os.inputText({
		title: i18n.ts._preferencesProfile.profileName,
		text: i18n.ts._preferencesProfile.profileNameDescription + '\n' + i18n.ts._preferencesProfile.profileNameDescription2,
		placeholder: prefer.profile.name || null,
		default: prefer.profile.name || null,
	});
	if (canceled || name == null || name.trim() === '') return;

	prefer.renameProfile(name);
}

function exportCurrentProfile() {
	const p = prefer.profile;
	const owner = currentPortableOwner();
	const documents = portableDocumentsForOwner(
		stripLocalOnlyDocuments(getPreferenceDocumentsSnapshot() ?? documentsFromProfile(p)),
		owner,
	);
	const portableProfile = portableProfileForOwner(stripLocalOnlyProfile(p), owner);
	const bundle: PreferenceBundle = {
		schemaVersion: 2,
		type: 'misskey-preference-profile-bundle',
		exportedAt: Date.now(),
		profile: portableProfile,
		documents,
	};
	const txtBlob = new Blob([JSON.stringify(bundle)], { type: 'text/plain' });
	const dummya = window.document.createElement('a');
	dummya.href = URL.createObjectURL(txtBlob);
	dummya.download = `${p.name || p.id}.misskeypreferences`;
	dummya.click();
}

function importProfile() {
	const input = window.document.createElement('input');
	input.type = 'file';
	input.accept = '.misskeypreferences';
	input.onchange = async () => {
		if (input.files == null || input.files.length === 0) return;

		try {
			const file = input.files[0];
			const txt = await file.text();
			const imported = JSON.parse(txt) as unknown;
			const workspace = workspaceFromImported(imported, false);

			miLocalStorage.setItem('hidePreferencesRestoreSuggestion', 'true');
			shouldSuggestRestoreBackup.value = false;
			applyWorkspace(workspace);
		} catch (err) {
			console.error('Failed to import preference profile', err);
			await os.alert({
				type: 'error',
				title: i18n.ts.somethingHappened,
			});
		}
	};

	input.click();
}

function stripLocalOnlyBackupValue(value: unknown): { value: unknown; changed: boolean } {
	const copy = clone(value) as any;
	let changed = false;

	if (copy?.preferences != null && typeof copy.preferences === 'object') {
		for (const key of LOCAL_ONLY_PREFERENCE_KEYS) {
			if (!(key in copy.preferences)) continue;
			delete copy.preferences[key];
			changed = true;
		}
	}

	if (copy?.document?.baseValues != null && typeof copy.document.baseValues === 'object') {
		for (const key of LOCAL_ONLY_PREFERENCE_KEYS) {
			if (!(key in copy.document.baseValues)) continue;
			delete copy.document.baseValues[key];
			changed = true;
		}
	}

	if (Array.isArray(copy?.documents)) {
		for (const overlay of copy.documents) {
			if (overlay?.values == null || typeof overlay.values !== 'object') continue;
			for (const key of LOCAL_ONLY_PREFERENCE_KEYS) {
				if (!(key in overlay.values)) continue;
				delete overlay.values[key];
				changed = true;
			}
		}
	}

	return { value: copy, changed };
}

async function scrubBackupRegistryKey(scope: string[], key: string): Promise<void> {
	for (let attempt = 0; attempt < 3; attempt++) {
		let value: unknown;
		let expectedRevision: number | undefined;
		try {
			const detail = await misskeyApi('i/registry/get-detail', {
				scope,
				key,
			}) as { value: unknown; revision?: number };
			value = detail.value;
			expectedRevision = detail.revision;
		} catch (err) {
			const code = (err as { code?: string }).code;
			if (code === 'NO_SUCH_KEY') return;
			if (code !== 'UNKNOWN_API_ENDPOINT') throw err;
			value = await misskeyApi('i/registry/get', {
				scope,
				key,
			}).catch(legacyErr => {
				if ((legacyErr as { code?: string }).code === 'NO_SUCH_KEY') return undefined;
				throw legacyErr;
			});
			if (value === undefined) return;
		}

		const stripped = stripLocalOnlyBackupValue(value);
		if (!stripped.changed) return;
		try {
			await misskeyApi('i/registry/set', {
				scope,
				key,
				value: stripped.value,
				...(expectedRevision != null ? { expectedRevision } : {}),
			});
			return;
		} catch (err) {
			if ((err as { code?: string }).code !== 'REGISTRY_CONFLICT') throw err;
		}
	}

	throw new Error('backup scrub conflict retry limit exceeded');
}

export async function scrubLocalOnlyCloudBackups(): Promise<void> {
	if ($i == null) return;
	const [legacyKeys, v2Keys] = await Promise.all([
		misskeyApi('i/registry/keys', {
			scope: LEGACY_BACKUP_SCOPE,
		}),
		misskeyApi('i/registry/keys', {
			scope: V2_BACKUP_SCOPE,
		}),
	]);

	await Promise.all([
		...legacyKeys.map(key => scrubBackupRegistryKey(LEGACY_BACKUP_SCOPE, key)),
		...v2Keys.filter(key => !key.endsWith('.manifest')).map(key => scrubBackupRegistryKey(V2_BACKUP_SCOPE, key)),
	]);
}

const BACKUP_GENERATION_RETENTION_MS = 24 * 60 * 60 * 1000;

function isObsoleteGenerationBackupKey(key: string, generationPrefix: string, currentGeneration: string, publishedGeneration: string | null): boolean {
	if (!key.startsWith(generationPrefix)) return false;
	const rest = key.slice(generationPrefix.length);
	const separator = rest.indexOf('.');
	if (separator <= 0) return false;
	const generation = rest.slice(0, separator);
	if (generation === currentGeneration || generation === publishedGeneration) return false;
	const createdAt = timeFromId(generation);
	// A concurrent backup may have written its generation documents but not its
	// pointer yet. Only prune generations old enough that they cannot plausibly
	// belong to an in-flight backup.
	return createdAt != null && createdAt < Date.now() - BACKUP_GENERATION_RETENTION_MS;
}

async function pruneSupersededGenerationBackups(profileId: string, generation: string): Promise<void> {
	const keys = await misskeyApi('i/registry/keys', {
		scope: V2_BACKUP_SCOPE,
	});
	const generationPrefix = `${profileId}.generation.`;
	const fixedKeys = new Set((['profile', 'overlays', 'manifest'] as const).map(kind => backupKey(profileId, kind)));
	const pointer = await misskeyApi('i/registry/get', {
		scope: V2_BACKUP_SCOPE,
		key: backupPointerKey(profileId),
	}).catch(err => {
		if ((err as { code?: string }).code === 'NO_SUCH_KEY') return null;
		throw err;
	});
	const publishedGeneration = typeof (pointer as { generation?: unknown } | null)?.generation === 'string'
		? (pointer as unknown as { generation: string }).generation
		: null;
	const obsoleteKeys = keys.filter(key =>
		isObsoleteGenerationBackupKey(key, generationPrefix, generation, publishedGeneration) || fixedKeys.has(key),
	);
	await Promise.all(obsoleteKeys.map(key => misskeyApi('i/registry/remove', {
		scope: V2_BACKUP_SCOPE,
		key,
	})));
}

function documentsLogicalClock(documents: PreferenceDocuments): ClientStorageLogicalClock {
	let merged: ClientStorageLogicalClock | null = null;
	const fold = (entry: ClientStorageValueEntry) => {
		const entryClock = entry.clock ?? legacyLogicalClock(entry.updatedAt);
		merged = merged == null
			? entryClock
			: mergeLogicalClocks(merged, entryClock, merged.wallTime, entry.updatedAt);
	};
	for (const entry of Object.values(documents.profileDocument.baseValues)) {
		fold(entry);
	}
	for (const overlay of documents.overlays) {
		for (const entry of Object.values(overlay.values)) {
			fold(entry);
		}
	}
	fold({
		value: null,
		updatedAt: documents.manifest.updatedAt,
		clock: documents.manifest.clock,
	});
	return merged ?? legacyLogicalClock(documents.profileDocument.modifiedAt);
}

async function publishBackupPointer(profileId: string, generation: string, documents: PreferenceDocuments, candidateClock = documentsLogicalClock(documents)): Promise<void> {
	for (let attempt = 0; attempt < 3; attempt++) {
		let currentValue: { generation?: unknown; updatedAt?: unknown; clock?: ClientStorageLogicalClock } | null = null;
		let expectedRevision: number | null | undefined;
		try {
			const detail = await misskeyApi('i/registry/get-detail', {
				scope: V2_BACKUP_SCOPE,
				key: backupPointerKey(profileId),
			}) as { value?: { generation?: unknown; updatedAt?: unknown; clock?: ClientStorageLogicalClock }; revision?: number };
			currentValue = detail.value ?? null;
			expectedRevision = detail.revision ?? null;
		} catch (err) {
			const code = (err as { code?: string }).code;
			if (code === 'NO_SUCH_KEY') {
				expectedRevision = null;
			} else if (code === 'UNKNOWN_API_ENDPOINT') {
				// 旧サーバーではCASを提供できない。Tempura backendではdetail/CASを使い、
				// 旧サーバーでは従来互換のlast-write-winsに留める。
				await misskeyApi('i/registry/set', {
					scope: V2_BACKUP_SCOPE,
					key: backupPointerKey(profileId),
					value: {
						schemaVersion: 2,
						generation,
						updatedAt: Date.now(),
						clock: candidateClock,
					},
				});
				return;
			} else {
				throw err;
			}
		}

		if (currentValue?.clock != null) {
			const currentCoversCandidate = logicalClockCovers(
				currentValue.clock,
				candidateClock,
				currentValue.clock.wallTime,
				candidateClock.wallTime,
			);
			const candidateCoversCurrent = logicalClockCovers(
				candidateClock,
				currentValue.clock,
				candidateClock.wallTime,
				currentValue.clock.wallTime,
			);
			if (currentCoversCandidate || !candidateCoversCurrent) return;
		}

		try {
			await misskeyApi('i/registry/set', {
				scope: V2_BACKUP_SCOPE,
				key: backupPointerKey(profileId),
				value: {
					schemaVersion: 2,
					generation,
					updatedAt: Date.now(),
					clock: candidateClock,
				},
				...(expectedRevision !== undefined ? { expectedRevision } : {}),
			});
			return;
		} catch (err) {
			if ((err as { code?: string }).code !== 'REGISTRY_CONFLICT') throw err;
		}
	}

	throw new Error('backup pointer conflict retry limit exceeded');
}

export async function cloudBackup() {
	if ($i == null) return;
	if (!canAutoBackup()) {
		throw new Error('cannot auto backup for this profile');
	}

	const documents = portableDocumentsForOwner(
		stripLocalOnlyDocuments(getPreferenceDocumentsSnapshot() ?? documentsFromProfile(prefer.profile)),
		{ host, accountId: $i.id },
	);
	const profileId = documents.profileDocument.id;
	const generation = genId();
	const backupClock = documentsLogicalClock(documents);
	await Promise.all([
		misskeyApi('i/registry/set', {
			scope: V2_BACKUP_SCOPE,
			key: backupGenerationKey(profileId, generation, 'profile'),
			value: {
				schemaVersion: 2,
				generation,
				clock: backupClock,
				document: documents.profileDocument,
			},
		}),
		misskeyApi('i/registry/set', {
			scope: V2_BACKUP_SCOPE,
			key: backupGenerationKey(profileId, generation, 'overlays'),
			value: {
				schemaVersion: 2,
				generation,
				documents: documents.overlays,
			},
		}),
		misskeyApi('i/registry/set', {
			scope: V2_BACKUP_SCOPE,
			key: backupGenerationKey(profileId, generation, 'manifest'),
			value: {
				schemaVersion: 2,
				generation,
				document: documents.manifest,
			},
		}),
	]);
	await publishBackupPointer(profileId, generation, documents, backupClock);
	try {
		await pruneSupersededGenerationBackups(profileId, generation);
	} catch (err) {
		console.error('Failed to prune superseded preference backups', err);
	}
}

export async function listCloudBackups(): Promise<CloudBackupReference[]> {
	const [legacyKeys, v2Keys] = await Promise.all([
		misskeyApi('i/registry/keys', {
			scope: LEGACY_BACKUP_SCOPE,
		}),
		misskeyApi('i/registry/keys', {
			scope: V2_BACKUP_SCOPE,
		}).catch(err => {
			if ((err as { code?: string }).code === 'UNKNOWN_API_ENDPOINT') return [];
			throw err;
		}),
	]);

	const pointerValues = new Map<string, { generation?: unknown; clock?: ClientStorageLogicalClock }>();
	await Promise.all(v2Keys.filter(key => key.endsWith('.current')).map(async key => {
		const value = await misskeyApi('i/registry/get', {
			scope: V2_BACKUP_SCOPE,
			key,
		}).catch(() => null);
		if (value != null && typeof value === 'object') {
			pointerValues.set(key.slice(0, -'.current'.length), value as { generation?: unknown; clock?: ClientStorageLogicalClock });
		}
	}));

	const generationGroups = new Map<string, {
		profileId: string;
		generation: string;
		kinds: Set<'profile' | 'overlays' | 'manifest'>;
	}>();
	for (const key of v2Keys) {
		const parsed = parseGenerationDocumentKey(key);
		if (parsed == null) continue;
		const groupId = `${parsed.profileId}:${parsed.generation}`;
		const group = generationGroups.get(groupId) ?? {
			profileId: parsed.profileId,
			generation: parsed.generation,
			kinds: new Set<'profile' | 'overlays' | 'manifest'>(),
		};
		group.kinds.add(parsed.kind);
		generationGroups.set(groupId, group);
	}

	const generationBackups = (await Promise.all([...generationGroups.values()]
		.filter(group => group.kinds.has('profile') && group.kinds.has('overlays') && group.kinds.has('manifest'))
		.map(async group => {
			let name = decodeURIComponent(group.profileId);
			const value = await misskeyApi('i/registry/get', {
				scope: V2_BACKUP_SCOPE,
				key: backupGenerationKey(group.profileId, group.generation, 'profile'),
			}).catch(() => null);
			const generationClock = (value as unknown as { clock?: ClientStorageLogicalClock } | null)?.clock;
			const pointer = pointerValues.get(group.profileId);
			if (pointer?.generation != null && pointer.generation !== group.generation && pointer.clock != null && generationClock != null) {
				const pointerCoversGeneration = logicalClockCovers(pointer.clock, generationClock, pointer.clock.wallTime, generationClock.wallTime);
				const generationCoversPointer = logicalClockCovers(generationClock, pointer.clock, generationClock.wallTime, pointer.clock.wallTime);
				if (pointerCoversGeneration && !generationCoversPointer) return null;
			} else if (pointer?.generation != null && pointer.generation !== group.generation) {
				return null;
			}
			const documentName = (value as unknown as { document?: { name?: unknown } } | null)?.document?.name;
			if (typeof documentName === 'string' && documentName !== '') name = documentName;
			const createdAt = timeFromId(group.generation);
			if (createdAt != null) name = `${name} (${dateTimeFormat.format(createdAt)})`;
			return {
				id: `v2-generation:${group.profileId}:${group.generation}`,
				name,
				version: 2 as const,
				backupId: group.profileId,
				createdAt: createdAt ?? 0,
			};
		})))
		.filter((backup): backup is NonNullable<typeof backup> => backup != null)
		.sort((a, b) => b.createdAt - a.createdAt);
	const generationBackupIds = new Set(generationBackups.map(backup => backup.backupId));

	const fixedBackups = await Promise.all(v2Keys
		.filter(key => key.endsWith('.profile') && !key.includes('.generation.'))
		.map(key => key.slice(0, -'.profile'.length))
		.filter(backupId => !generationBackupIds.has(backupId))
		.map(async backupId => {
			let name = decodeURIComponent(backupId);
			const value = await misskeyApi('i/registry/get', {
				scope: V2_BACKUP_SCOPE,
				key: backupKey(backupId, 'profile'),
			}).catch(() => null);
			const documentName = (value as unknown as { document?: { name?: unknown } } | null)?.document?.name;
			if (typeof documentName === 'string' && documentName !== '') name = documentName;
			return {
				id: `v2:${backupId}`,
				name,
				version: 2 as const,
			};
		}));
	const v2Backups = [
		...generationBackups.map(({ backupId: _backupId, createdAt: _createdAt, ...backup }) => backup),
		...fixedBackups,
	];

	return [
		...legacyKeys.map(name => ({
			id: `legacy:${name}`,
			name,
			version: 1 as const,
		})),
		...v2Backups,
	];
}

export async function deleteCloudBackup(backup: CloudBackupReference) {
	if (backup.version === 1) {
		await os.apiWithDialog('i/registry/remove', {
			scope: LEGACY_BACKUP_SCOPE,
			key: backup.name,
		});
		return;
	}

	const generationBackup = parseGenerationBackupId(backup.id);
	if (generationBackup != null) {
		const keys = await misskeyApi('i/registry/keys', {
			scope: V2_BACKUP_SCOPE,
		});
		const generationPrefix = `${generationBackup.profileId}.generation.${generationBackup.generation}.`;
		const fixedKeys = new Set((['profile', 'overlays', 'manifest'] as const).map(kind => backupKey(generationBackup.profileId, kind)));
		const pointerKey = backupPointerKey(generationBackup.profileId);
		const pointer = await misskeyApi('i/registry/get', {
			scope: V2_BACKUP_SCOPE,
			key: pointerKey,
		}).catch(() => null);
		const deletePointer = (pointer as { generation?: unknown } | null)?.generation === generationBackup.generation;
		await Promise.all(keys
			.filter(key => key.startsWith(generationPrefix) || fixedKeys.has(key) || (deletePointer && key === pointerKey))
			.map(key => misskeyApi('i/registry/remove', {
				scope: V2_BACKUP_SCOPE,
				key,
			})));
		os.success();
		return;
	}

	const encodedName = backup.id.slice('v2:'.length);
	await Promise.all([
		misskeyApi('i/registry/remove', {
			scope: V2_BACKUP_SCOPE,
			key: backupKey(encodedName, 'profile'),
		}),
		misskeyApi('i/registry/remove', {
			scope: V2_BACKUP_SCOPE,
			key: backupKey(encodedName, 'overlays'),
		}),
		misskeyApi('i/registry/remove', {
			scope: V2_BACKUP_SCOPE,
			key: backupKey(encodedName, 'manifest'),
		}),
	]);
	os.success();
}

export async function restoreFromCloudBackup() {
	if ($i == null) return;

	const backups = await listCloudBackups();

	if (backups.length === 0) {
		os.alert({
			type: 'warning',
			title: i18n.ts._preferencesBackup.noBackupsFoundTitle,
			text: i18n.ts._preferencesBackup.noBackupsFoundDescription,
		});
		return;
	}

	const select = await os.select({
		title: i18n.ts._preferencesBackup.selectBackupToRestore,
		text: 'ℹ️ ' + i18n.ts._preferencesProfile.restoreBackupOverwritesCurrentProfile + ' ' + i18n.ts._preferencesProfile.restoreBackupCanRelinkProfileSync,
		items: backups.map(backup => ({
			label: backup.name,
			value: backup.id,
		})),
	});
	if (select.canceled) return;
	if (select.result == null) return;

	const backup = backups.find(candidate => candidate.id === select.result);
	if (backup == null) return;

	let workspace: { profile: PreferencesProfile; documents: PreferenceDocuments };
	if (backup.version === 1) {
		const profile = await misskeyApi('i/registry/get', {
			scope: LEGACY_BACKUP_SCOPE,
			key: backup.name,
		});
		workspace = workspaceFromImported(profile, true);
	} else {
		const generationBackup = parseGenerationBackupId(backup.id);
		const encodedName = generationBackup?.profileId ?? backup.id.slice('v2:'.length);
		const documentKeys = generationBackup == null
			? (['profile', 'overlays', 'manifest'] as const).map(kind => backupKey(encodedName, kind))
			: (['profile', 'overlays', 'manifest'] as const).map(kind => backupGenerationKey(encodedName, generationBackup.generation, kind));
		const [profileValue, overlaysValue, manifestValue] = await Promise.all(documentKeys.map(key =>
			misskeyApi('i/registry/get', {
				scope: V2_BACKUP_SCOPE,
				key,
			}),
		));
		const generations = [profileValue, overlaysValue, manifestValue].map(value =>
			typeof (value as unknown as { generation?: unknown }).generation === 'string'
				? (value as unknown as { generation: string }).generation
				: null,
		);
		if (new Set(generations).size !== 1) {
			os.alert({
				type: 'error',
				text: i18n.ts._preferencesBackup.backupInconsistent,
			});
			return;
		}
		const documents = {
			profileDocument: (profileValue as unknown as { document: PreferenceDocuments['profileDocument'] }).document,
			overlays: (overlaysValue as unknown as { documents: PreferenceDocuments['overlays'] }).documents,
			manifest: (manifestValue as unknown as { document: PreferenceDocuments['manifest'] }).document,
		};
		workspace = workspaceFromImported({
			schemaVersion: 2,
			type: 'misskey-preference-profile-bundle',
			exportedAt: Date.now(),
			profile: composeLegacyPreferenceProfile(documents.profileDocument, documents.overlays, documents.manifest) as PreferencesProfile,
			documents,
		}, true);
	}

	miLocalStorage.setItem('hidePreferencesRestoreSuggestion', 'true');
	store.set('enablePreferencesAutoCloudBackup', true);
	shouldSuggestRestoreBackup.value = false;
	await pausePreferenceProfileSync();
	applyWorkspace(workspace);
}

export async function enableAutoBackup() {
	if (!canAutoBackup()) {
		await renameProfile();
	}

	if (!canAutoBackup()) {
		return;
	}

	store.set('enablePreferencesAutoCloudBackup', true);
}

export const shouldSuggestRestoreBackup = ref(false);

if ($i != null) {
	if (new Date($i.createdAt).getTime() > (Date.now() - 1000 * 60 * 30)) { // アカウント作成直後は意味ないので除外
		miLocalStorage.setItem('hidePreferencesRestoreSuggestion', 'true');
	} else {
		if (miLocalStorage.getItem('hidePreferencesRestoreSuggestion') !== 'true') {
			Promise.all([
				misskeyApi('i/registry/keys', {
					scope: LEGACY_BACKUP_SCOPE,
				}),
				misskeyApi('i/registry/keys', {
					scope: V2_BACKUP_SCOPE,
				}),
			]).then(([legacyKeys, v2Keys]) => {
				if (legacyKeys.length === 0 && v2Keys.length === 0) {
					miLocalStorage.setItem('hidePreferencesRestoreSuggestion', 'true');
				} else {
					shouldSuggestRestoreBackup.value = true;
				}
			});
		}
	}
}

export function hideRestoreBackupSuggestion() {
	miLocalStorage.setItem('hidePreferencesRestoreSuggestion', 'true');
	shouldSuggestRestoreBackup.value = false;
}
