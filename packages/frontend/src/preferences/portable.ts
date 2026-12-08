/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { ClientStoragePreferenceSlot } from '@@/js/client-storage.js';
import type { PreferenceDocuments } from '@/client-storage/preferences.js';
import type { PreferencesProfile } from '@/preferences/manager.js';

function clone<T>(value: T): T {
	return JSON.parse(JSON.stringify(value));
}

function normalizePreferenceSlot(slot: ClientStoragePreferenceSlot | undefined): Required<ClientStoragePreferenceSlot> {
	return {
		server: slot?.server ?? null,
		account: slot?.account ?? null,
		device: slot?.device ?? null,
	};
}

export function slotBelongsToPortableOwner(slot: ClientStoragePreferenceSlot | undefined, owner: { host: string; accountId: string }): boolean {
	const normalized = normalizePreferenceSlot(slot);
	if (normalized.device != null) return false;
	if (normalized.server != null && normalized.server !== owner.host) return false;
	if (normalized.account != null) {
		return normalized.server === owner.host && normalized.account === owner.accountId;
	}
	return true;
}

function slotFromSerializedSyncSubject(subject: string): ClientStoragePreferenceSlot | undefined {
	try {
		const parsed = JSON.parse(subject) as { slot?: ClientStoragePreferenceSlot };
		return parsed.slot;
	} catch {
		return undefined;
	}
}

export function portableDocumentsForOwner(documents: PreferenceDocuments, owner: { host: string; accountId: string }): PreferenceDocuments {
	return {
		...clone(documents),
		overlays: documents.overlays
			.filter(overlay => slotBelongsToPortableOwner(overlay.slot, owner))
			.map(overlay => clone(overlay)),
		manifest: {
			...clone(documents.manifest),
			policies: Object.fromEntries(
				Object.entries(documents.manifest.policies)
					.filter(([subject]) => slotBelongsToPortableOwner(slotFromSerializedSyncSubject(subject), owner)),
			),
		},
	};
}

export function portableProfileForOwner(profile: PreferencesProfile, owner: { host: string; accountId: string }): PreferencesProfile {
	const copy = clone(profile);
	const preferences = copy.preferences as Record<string, [ClientStoragePreferenceSlot, unknown, unknown][]>;
	for (const key of Object.keys(preferences)) {
		preferences[key] = preferences[key].filter(([slot]) => slotBelongsToPortableOwner(slot, owner));
	}
	return copy;
}
