/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const CLIENT_STORAGE_DB_NAME = 'misskey-client-v2';
export const CLIENT_STORAGE_DB_VERSION = 1;
export const CLIENT_STORAGE_AUTH_BOOT_RECOVERY_KEY = 'authBootRecovery';

export const CLIENT_STORAGE_STORES = {
	meta: 'meta',
	authAccounts: 'authAccounts',
	authMeta: 'authMeta',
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

export function authAccountKey(host: string, accountId: string): string {
	return `${host}/${accountId}`;
}
