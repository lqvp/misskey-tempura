/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const CLIENT_STORAGE_DB_NAME = 'misskey-client-v2';
export const CLIENT_STORAGE_DB_VERSION = 2;
export const CLIENT_STORAGE_AUTH_BOOT_RECOVERY_KEY = 'authBootRecovery';
export const CLIENT_STORAGE_AUTH_DELETED_ACCOUNTS_KEY = 'authBookDeletedAccounts';
export const CLIENT_STORAGE_AUTH_MIGRATION_LOCK = 'misskey-tempura-authbook-migration';
export const LOCAL_ONLY_PREFERENCE_KEYS: ReadonlySet<string> = new Set(['accounts', 'openaiToken']);

export const CLIENT_STORAGE_STORES = {
	meta: 'meta',
	authAccounts: 'authAccounts',
	authMeta: 'authMeta',
	preferenceProfiles: 'preferenceProfiles',
	preferenceOverlays: 'preferenceOverlays',
	syncManifests: 'syncManifests',
	syncLinks: 'syncLinks',
	clientState: 'clientState',
} as const;

export type ClientStorageMetaRecord = {
	key: string;
	value: unknown;
};

export type ClientStorageAuthAccount = {
	key: string;
	host: string;
	accountId: string;
	username: string;
	token?: string;
	userCache?: unknown;
	status: 'active' | 'invalid' | 'unknown';
	updatedAt: number;
	order?: number;
};

export type ClientStorageAuthMeta = {
	key: 'currentAccountKey';
	value: string | null;
};

export type ClientStoragePreferenceSlot = {
	server?: string | null;
	account?: string | null;
	device?: string | null;
};

export type ClientStorageLogicalClock = {
	deviceId: string;
	counter: number;
	wallTime: number;
	versions: Record<string, number>;
};

export type ClientStorageItemClock = {
	value: unknown;
	updatedAt: number;
	clock?: ClientStorageLogicalClock;
};

export type ClientStorageValueEntry = {
	value: unknown;
	updatedAt: number;
	clock?: ClientStorageLogicalClock;
	tombstone?: boolean;
	itemAdditions?: ClientStorageItemClock[];
	itemTombstones?: ClientStorageItemClock[];
};

export type ClientStoragePreferenceProfileDocument = {
	schemaVersion: 2;
	id: string;
	name: string;
	version: string;
	modifiedAt: number;
	baseValues: Record<string, ClientStorageValueEntry>;
};

export type ClientStoragePreferenceOverlayDocument = {
	schemaVersion: 2;
	key: string;
	slot: ClientStoragePreferenceSlot;
	values: Record<string, ClientStorageValueEntry>;
	updatedAt: number;
};

export type ClientStorageSyncManifest = {
	schemaVersion: 2;
	profileId: string;
	policies: Record<string, {
		enabled: boolean;
		updatedAt: number;
	}>;
	updatedAt: number;
	clock?: ClientStorageLogicalClock;
};

export type ClientStorageSyncLink = {
	schemaVersion: 2;
	profileId: string;
	owner: {
		host: string;
		accountId: string;
	};
	registry: {
		scope: string[];
		key: string;
	};
	capability: 'supported' | 'unsupported' | 'unknown';
	status: 'active' | 'paused' | 'unsupported' | 'detached';
	lastError?: string;
	updatedAt: number;
};

export function authAccountKey(host: string, accountId: string): string {
	return `${host}/${accountId}`;
}
