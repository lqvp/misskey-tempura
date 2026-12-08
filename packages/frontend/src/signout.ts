/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { apiUrl, host } from '@@/js/config.js';
import { CLIENT_STORAGE_DB_NAME } from '@@/js/client-storage.js';
import { cloudBackup } from '@/preferences/utility.js';
import { store } from '@/store.js';
import { alert, waiting } from '@/os.js';
import { unisonReload } from '@/utility/unison-reload.js';
import { clear as clearIdbProxy, del } from '@/utility/idb-proxy.js';
import { $i } from '@/i.js';
import { encodePushSubscriptionKey } from '@/utility/encode-push-subscription-key.js';
import { cancelClientStorageClose, closeClientStorageDb, requestClientStorageClose } from '@/client-storage/db.js';
import { scrubPreferenceValues } from '@/client-storage/preferences.js';
import { getAccounts, removeAccount } from '@/accounts.js';
import { miLocalStorage } from '@/local-storage.js';
import { prefer } from '@/preferences.js';
import { i18n } from '@/i18n.js';

async function getPushSubscription(): Promise<PushSubscription | null> {
	if (!('serviceWorker' in navigator) || navigator.serviceWorker.controller == null) return null;
	const registration = await navigator.serviceWorker.ready;
	return registration.pushManager.getSubscription();
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
	return Promise.race([
		promise,
		new Promise<T>((_, reject) => window.setTimeout(() => reject(new Error('operation timed out')), timeoutMs)),
	]);
}

async function unregisterPushSubscriptionOnServer(push: PushSubscription, token: string): Promise<void> {
	const response = await window.fetch(`${apiUrl}/sw/unregister`, {
		method: 'POST',
		body: JSON.stringify({
			endpoint: push.endpoint,
			auth: encodePushSubscriptionKey(push.getKey('auth')),
			publickey: encodePushSubscriptionKey(push.getKey('p256dh')),
			i: token,
		}),
		credentials: 'omit',
		cache: 'no-cache',
		keepalive: true,
		headers: {
			'Content-Type': 'application/json',
		},
	});
	if (!response.ok) throw new Error(`sw/unregister failed: ${response.status}`);
}

async function unregisterCurrentAccountPush(): Promise<PushSubscription | null> {
	let push: PushSubscription | null = null;
	try {
		push = await withTimeout(getPushSubscription(), 5000);
	} catch (err) {
		console.error('Failed to read push subscription', err);
		return null;
	}
	if (push == null) return null;

	try {
		// ブラウザの購読はアカウント間で共有されるため、ここではサーバー側の
		// 現在アカウント分だけを解除する。ブラウザ側の購読解除は、有効な
		// アカウントが残っていない場合に限る。
		await withTimeout(unregisterPushSubscriptionOnServer(push, $i!.token), 5000);
	} catch (err) {
		console.error('Failed to unregister push subscription for the current account', err);
	}

	return push;
}

async function removeCurrentAccountState(userId: string): Promise<void> {
	await Promise.allSettled([
		del(`pizzax::base::${userId}`),
		del(`pizzax::base::cache::${userId}`),
		del(`pizzax::deck::${userId}`),
		del(`pizzax::deck::cache::${userId}`),
	]);
}

/**
 * 現在アカウントだけをログアウトする。
 * PreferenceProfile と非 sensitive な端末状態は残し、他アカウントの認証情報も消さない。
 */
export async function signout(showWaiting = true) {
	if (!$i) return;

	const doneWaiting = showWaiting ? waiting() : null;

	if (store.s.enablePreferencesAutoCloudBackup) {
		try {
			await cloudBackup();
		} catch {
			// nop
		}
	}

	const userId = $i.id;
	const push = await unregisterCurrentAccountPush();

	const openaiTokenFallbackSlot = JSON.parse(JSON.stringify(prefer.getMatchedRecordOf('openaiToken')[0]));
	try {
		await scrubPreferenceValues(['openaiToken'], {
			account: { server: host, id: userId },
			fallbackSlot: openaiTokenFallbackSlot,
		});
		prefer.reloadProfile();
	} catch (err) {
		console.error('Failed to scrub preference values during signout', err);
		doneWaiting?.();
		await alert({
			type: 'error',
			title: i18n.ts.somethingHappened,
		});
		return;
	}

	try {
		await removeAccount(host, userId);
	} catch (err) {
		console.error('Failed to remove account credentials during signout', err);
		doneWaiting?.();
		await alert({
			type: 'error',
			title: i18n.ts.somethingHappened,
		});
		return;
	}
	miLocalStorage.removeItem('account');
	await removeCurrentAccountState(userId);

	try {
		const remainingAccounts = await getAccounts();
		if (push != null && !remainingAccounts.some(account => account.token != null)) {
			await push.unsubscribe();
		}
	} catch (err) {
		console.error('Failed to clean up the browser push subscription', err);
	}

	unisonReload('/');
}

/**
 * 端末へ保存された client data を明示的に初期化する。
 * 通常のログアウトとは分離された破壊的操作。
 */
export async function resetDevice(showWaiting = true) {
	const doneWaiting = showWaiting ? waiting() : null;

	if ($i && store.s.enablePreferencesAutoCloudBackup) {
		try {
			await cloudBackup();
		} catch {
			// nop
		}
	}

	requestClientStorageClose();
	await closeClientStorageDb();
	// BroadcastChannel経由のclose要求を他タブへ配送し、indexedDB削除が
	// 既存接続でblockedになるのを避ける。shutdown中は他タブがclient storageを
	// 開き直さないため、ここでの待機後も新規接続で競合しない。
	await new Promise(resolve => window.setTimeout(resolve, 300));

	function deleteDatabase(name: string): Promise<void> {
		return new Promise((resolve, reject) => {
			const timeout = window.setTimeout(() => reject(new Error(`Timed out deleting ${name}`)), 5000);
			const request = indexedDB.deleteDatabase(name);
			request.onsuccess = () => {
				window.clearTimeout(timeout);
				resolve();
			};
			request.onerror = () => {
				window.clearTimeout(timeout);
				reject(request.error ?? new Error(`Failed to delete ${name}`));
			};
		});
	}

	try {
		// idb-keyvalは開いているIndexedDB接続を外部からcloseできないため、
		// deleteDatabaseがblockedになってもデータが残らないよう先に空にする。
		await clearIdbProxy();
		await Promise.all([
			'MisskeyClient',
			CLIENT_STORAGE_DB_NAME,
		].map(name => deleteDatabase(name)));
	} catch (err) {
		console.error('Failed to delete client storage during device reset', err);
		cancelClientStorageClose();
		doneWaiting?.();
		await alert({
			type: 'error',
			title: i18n.ts.somethingHappened,
		});
		return;
	}

	try {
		// ここまででkeyval-storeの中身は削除済み。自分のタブが接続を保持していて
		// DB自体の削除がblockedになる場合があるため、DB削除はbest-effortに留める。
		await deleteDatabase('keyval-store');
	} catch (err) {
		console.warn('Failed to delete the emptied keyval-store database', err);
	}

	localStorage.clear();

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
