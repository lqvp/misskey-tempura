/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { host } from '@@/js/config.js';
import { authAccountKey } from '@@/js/client-storage.js';
import { getAuthAccount, isAuthBookHydrated } from '@/client-storage/db.js';
import { get } from '@/utility/idb-proxy.js';

export async function getAccountFromId(id: string): Promise<{ id: string; token: string } | undefined> {
	if (isAuthBookHydrated()) {
		try {
			const account = await getAuthAccount(authAccountKey(host, id));
			if (account?.status !== 'invalid' && account?.token != null) {
				return { id, token: account.token };
			}
		} catch (err) {
			console.warn('Failed to read AuthBook account', err);
		}
		return undefined;
	}

	try {
		const baseState = await get('pizzax::base') as { accountTokens?: Record<string, string> } | undefined;
		const token = baseState?.accountTokens?.[host + '/' + id];
		if (token) {
			return { id, token };
		}
	} catch (err) {
		console.warn('Failed to read legacy account tokens', err);
	}

	console.log('Accounts are not recorded');
	return undefined;
}
