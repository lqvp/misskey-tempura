/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { reactive } from 'vue';
import * as Misskey from 'misskey-js';
import { miLocalStorage } from '@/local-storage.js';
import { getCurrentAuthAccountSnapshot, isAuthBookHydrated } from '@/client-storage/db.js';

// TODO: 他のタブと永続化されたstateを同期

type AccountWithToken = Misskey.entities.MeDetailed & { token: string };

function readAuthBookAccountData(): AccountWithToken | null {
	const account = getCurrentAuthAccountSnapshot();
	if (account?.token == null || account.status === 'invalid') return null;
	if (account.userCache == null || typeof account.userCache !== 'object') return null;
	return {
		...account.userCache as Misskey.entities.MeDetailed,
		token: account.token,
	};
}

const authBookAccountData = readAuthBookAccountData();
const accountData = authBookAccountData != null
	? authBookAccountData
	: (!isAuthBookHydrated() ? miLocalStorage.getItem('account') : null);

// TODO: 外部からはreadonlyに
export const $i = accountData ? reactive(typeof accountData === 'string' ? JSON.parse(accountData) as AccountWithToken : accountData) : null;

export const iAmModerator = $i != null && ($i.isAdmin === true || $i.isModerator === true);
// サブモデレーター (通報処理など一部のモデレーションだけを任されたロール) 以上か
export const iAmSubModerator = $i != null && (iAmModerator || $i.isSubModerator === true);
export const iAmAdmin = $i != null && $i.isAdmin;

export function ensureSignin() {
	if ($i == null) throw new Error('signin required');
	return $i;
}

export let notesCount = $i == null ? 0 : $i.notesCount;
export function incNotesCount() {
	notesCount++;
}

if (_DEV_) {
	(window as any).$i = $i;
}
