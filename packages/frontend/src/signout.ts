/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { apiUrl } from '@@/js/config.js';
import { CLIENT_STORAGE_DB_NAME } from '@@/js/client-storage.js';
import { cloudBackup } from '@/preferences/utility.js';
import { store } from '@/store.js';
import { waiting } from '@/os.js';
import { unisonReload } from '@/utility/unison-reload.js';
import { clear } from '@/utility/idb-proxy.js';
import { $i } from '@/i.js';
import { encodePushSubscriptionKey } from '@/utility/encode-push-subscription-key.js';
import { closeClientStorageDb, requestClientStorageClose } from '@/client-storage/db.js';

export async function signout(showWaiting = true) {
	if (!$i) return;

	if (showWaiting) {
		waiting();
	}

	if (store.s.enablePreferencesAutoCloudBackup) {
		try {
			await cloudBackup();
		} catch {
			// nop
		}
	}

	localStorage.clear();
	requestClientStorageClose();
	await closeClientStorageDb();
	// BroadcastChannel経由のclose要求を他タブへ配送し、indexedDB削除が
	// 既存接続でblockedになるのを避ける。削除後にunisonReloadするまで他タブは
	// reloadしないため、ここで短く待つだけで通常は接続が解放される。
	await new Promise(resolve => window.setTimeout(resolve, 100));

	const idbAbortController = new AbortController();
	const timeout = window.setTimeout(() => idbAbortController.abort(), 5000);

	const idbPromises = ['MisskeyClient', CLIENT_STORAGE_DB_NAME].map((name, i, arr) => new Promise<void>((res, rej) => {
		const delidb = indexedDB.deleteDatabase(name);
		delidb.onsuccess = () => res();
		delidb.onerror = e => rej(e);
		delidb.onblocked = () => idbAbortController.signal.aborted && rej(new Error('Operation aborted'));
	}));

	try {
		await Promise.race([
			Promise.all([
				...idbPromises,
				// idb keyval-storeはidb-keyvalライブラリによる別管理
				clear(),
			]),
			new Promise((_, rej) => idbAbortController.signal.addEventListener('abort', () => rej(new Error('Operation timed out')))),
		]);
	} catch {
		// nothing
	} finally {
		window.clearTimeout(timeout);
	}

	//#region Remove service worker registration
	try {
		const unregisterTimeout = new Promise<void>(resolve => window.setTimeout(resolve, 3000));
		await Promise.race([
			(async () => {
				if (navigator.serviceWorker.controller) {
					const registration = await navigator.serviceWorker.ready;
					const push = await registration.pushManager.getSubscription();
					if (push) {
						// Service Workerごと登録解除するので、この購読に紐づく全アカウントの登録を解除する
						await window.fetch(`${apiUrl}/sw/unregister`, {
							method: 'POST',
							body: JSON.stringify({
								endpoint: push.endpoint,
								auth: encodePushSubscriptionKey(push.getKey('auth')),
								publickey: encodePushSubscriptionKey(push.getKey('p256dh')),
							}),
							headers: {
								'Content-Type': 'application/json',
							},
						});
					}
				}

				const registrations = await navigator.serviceWorker.getRegistrations();
				await Promise.all(registrations.map(registration => registration.unregister()));
			})(),
			unregisterTimeout,
		]);
	} catch {
		// nothing
	}
	//#endregion

	unisonReload('/');
}
