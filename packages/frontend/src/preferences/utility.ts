/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ref, watch } from 'vue';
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
import { getPreferenceProfileSyncState, setPreferenceProfileSyncEnabled } from '@/preferences/profile-sync.js';
import {
	composeLegacyPreferenceProfile,
	getPreferenceDocumentsSnapshot,
	isPreferenceWorkspaceHydrated,
	replacePreferenceWorkspace,
	splitLegacyPreferenceProfile,
} from '@/client-storage/preferences.js';
import type { PreferenceDocuments } from '@/client-storage/preferences.js';
import { genId } from '@/utility/id.js';
import { LOCAL_ONLY_PREFERENCE_KEYS } from '@@/js/client-storage.js';

function canAutoBackup() {
	return prefer.profile.name != null && prefer.profile.name.trim() !== '';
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

function backupKey(name: string, documentKind: 'profile' | 'overlays' | 'manifest'): string {
	return `${encodeURIComponent(name)}.${documentKind}`;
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
	};
}

function stripLocalOnlyProfile(profile: PreferencesProfile): PreferencesProfile {
	const copy = clone(profile);
	delete (copy.preferences as Record<string, unknown>).accounts;
	return copy;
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
	documents = stripLocalOnlyDocuments(reidentifyDocuments(documents, profileId));
	const profile = composeLegacyPreferenceProfile(documents.profileDocument, documents.overlays, documents.manifest) as PreferencesProfile;
	return { profile, documents };
}

function applyWorkspace(workspace: { profile: PreferencesProfile; documents: PreferenceDocuments }): void {
	if (isPreferenceWorkspaceHydrated()) {
		replacePreferenceWorkspace(workspace.profile, workspace.documents);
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
	let profileSyncState = 'off';
	void getPreferenceProfileSyncState().then(state => {
		profileSyncState = state;
		profileSyncEnabled.value = state === 'active';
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
	const documents = stripLocalOnlyDocuments(getPreferenceDocumentsSnapshot() ?? documentsFromProfile(p));
	const bundle: PreferenceBundle = {
		schemaVersion: 2,
		type: 'misskey-preference-profile-bundle',
		exportedAt: Date.now(),
		profile: stripLocalOnlyProfile(p),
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

		const file = input.files[0];
		const txt = await file.text();
		const imported = JSON.parse(txt) as unknown;
		const workspace = workspaceFromImported(imported, false);

		miLocalStorage.setItem('hidePreferencesRestoreSuggestion', 'true');
		shouldSuggestRestoreBackup.value = false;
		applyWorkspace(workspace);
	};

	input.click();
}

export async function cloudBackup() {
	if ($i == null) return;
	if (!canAutoBackup()) {
		throw new Error('cannot auto backup for this profile');
	}

	const documents = stripLocalOnlyDocuments(getPreferenceDocumentsSnapshot() ?? documentsFromProfile(prefer.profile));
	const name = prefer.profile.name;
	await Promise.all([
		misskeyApi('i/registry/set', {
			scope: V2_BACKUP_SCOPE,
			key: backupKey(name, 'profile'),
			value: {
				schemaVersion: 2,
				document: documents.profileDocument,
			},
		}),
		misskeyApi('i/registry/set', {
			scope: V2_BACKUP_SCOPE,
			key: backupKey(name, 'overlays'),
			value: {
				schemaVersion: 2,
				documents: documents.overlays,
			},
		}),
		misskeyApi('i/registry/set', {
			scope: V2_BACKUP_SCOPE,
			key: backupKey(name, 'manifest'),
			value: {
				schemaVersion: 2,
				document: documents.manifest,
			},
		}),
	]);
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

	return [
		...legacyKeys.map(name => ({
			id: `legacy:${name}`,
			name,
			version: 1 as const,
		})),
		...v2Keys.filter(key => key.endsWith('.profile')).map(key => {
			const encodedName = key.slice(0, -'.profile'.length);
			const name = decodeURIComponent(encodedName);
			return {
				id: `v2:${encodedName}`,
				name,
				version: 2 as const,
			};
		}),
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

	const encodedName = backup.id.slice('v2:'.length);
	await Promise.all([
		misskeyApi('i/registry/remove', {
			scope: V2_BACKUP_SCOPE,
			key: `${encodedName}.profile`,
		}),
		misskeyApi('i/registry/remove', {
			scope: V2_BACKUP_SCOPE,
			key: `${encodedName}.overlays`,
		}),
		misskeyApi('i/registry/remove', {
			scope: V2_BACKUP_SCOPE,
			key: `${encodedName}.manifest`,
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
		const encodedName = backup.id.slice('v2:'.length);
		const [profileValue, overlaysValue, manifestValue] = await Promise.all([
			misskeyApi('i/registry/get', {
				scope: V2_BACKUP_SCOPE,
				key: `${encodedName}.profile`,
			}),
			misskeyApi('i/registry/get', {
				scope: V2_BACKUP_SCOPE,
				key: `${encodedName}.overlays`,
			}),
			misskeyApi('i/registry/get', {
				scope: V2_BACKUP_SCOPE,
				key: `${encodedName}.manifest`,
			}),
		]);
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
