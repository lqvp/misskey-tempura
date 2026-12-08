/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineAsyncComponent, ref } from 'vue';
import * as Misskey from 'misskey-js';
import { apiUrl, host } from '@@/js/config.js';
import type { MenuItem } from '@/types/menu.js';
import { showSuspendedDialog } from '@/utility/show-suspended-dialog.js';
import { i18n } from '@/i18n.js';
import { miLocalStorage } from '@/local-storage.js';
import { waiting, popup, popupMenu, success, alert } from '@/os.js';
import { unisonReload, reloadChannel } from '@/utility/unison-reload.js';
import { prefer } from '@/preferences.js';
import { store } from '@/store.js';
import { $i } from '@/i.js';
import { authAccountKey, CLIENT_STORAGE_AUTH_BOOT_RECOVERY_KEY } from '@@/js/client-storage.js';
import { deleteAuthAccount, getAuthAccountSnapshot, getAuthAccountsSnapshot, getCurrentAuthAccountKeySnapshot, isAuthBookHydrated, putAuthAccount, putClientStorageMeta, setCurrentAuthAccountKey } from '@/client-storage/db.js';
import { isIdbAvailable } from '@/utility/idb-proxy.js';
import { scrubPreferenceValues } from '@/client-storage/preferences.js';

type AccountWithToken = Misskey.entities.MeDetailed & { token: string };

async function putAuthBookAccount(accountHost: string, user: Misskey.entities.MeDetailed, token?: string, opts?: { create?: boolean }): Promise<void> {
	if (!isAuthBookHydrated()) return;

	const userCache = JSON.parse(JSON.stringify(user)) as Partial<AccountWithToken>;
	delete userCache.token;
	const key = authAccountKey(accountHost, user.id);
	const existing = getAuthAccountSnapshot(key);
	if (existing == null && opts?.create !== true) return;
	if (existing?.status === 'invalid' && opts?.create !== true) return;
	const order = existing?.order ?? Math.max(-1, ...getAuthAccountsSnapshot().map(account => account.order ?? -1)) + 1;

	await putAuthAccount({
		key,
		host: accountHost,
		accountId: user.id,
		username: user.username,
		token: token ?? existing?.token,
		userCache,
		status: 'active',
		updatedAt: Date.now(),
		order,
	}, opts?.create === true ? {} : { requireNonInvalidExisting: true });
}

async function setAuthBookCurrentAccount(accountHost: string, id: string): Promise<void> {
	if (!isAuthBookHydrated()) return;

	try {
		await setCurrentAuthAccountKey(authAccountKey(accountHost, id));
	} catch (err) {
		console.error('Failed to write AuthBook current account', err);
	}
}

async function setAuthBootRecoverySuppressed(suppressed: boolean): Promise<void> {
	if (!isAuthBookHydrated()) return;

	try {
		await putClientStorageMeta(CLIENT_STORAGE_AUTH_BOOT_RECOVERY_KEY, {
			suppressed,
			updatedAt: Date.now(),
		});
	} catch (err) {
		console.error('Failed to write AuthBook boot recovery state', err);
	}
}

async function invalidateAuthAccount(accountHost: string, id: string, user?: Misskey.entities.MeDetailed): Promise<void> {
	const key = authAccountKey(accountHost, id);
	const existing = getAuthAccountSnapshot(key);
	const userCache = user == null ? existing?.userCache : JSON.parse(JSON.stringify(user)) as Partial<AccountWithToken>;
	if (userCache != null && typeof userCache === 'object') {
		delete (userCache as Partial<AccountWithToken>).token;
	}

	if (isAuthBookHydrated()) {
		try {
			await putAuthAccount({
				key,
				host: existing?.host ?? accountHost,
				accountId: id,
				username: existing?.username ?? user?.username ?? id,
				userCache,
				status: 'invalid',
				updatedAt: Date.now(),
				order: existing?.order,
			});
		} catch (err) {
			console.error('Failed to mark AuthBook account invalid', err);
		}
	}

	try {
		const tokens = { ...store.s.accountTokens };
		delete tokens[key];
		await store.set('accountTokens', tokens);
	} catch (err) {
		console.error(err);
	}
}

export async function getAccounts(): Promise<{
	host: string;
	id: Misskey.entities.User['id'];
	username: Misskey.entities.User['username'];
	user?: Misskey.entities.MeDetailed | null;
	token: string | null;
}[]> {
	if (!isAuthBookHydrated()) {
		return prefer.s.accounts.map(([host, user]) => ({
			host,
			id: user.id,
			username: user.username,
			user: store.s.accountInfos[host + '/' + user.id],
			token: store.s.accountTokens[host + '/' + user.id] ?? null,
		}));
	}

	return getAuthAccountsSnapshot()
		.sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) || a.key.localeCompare(b.key))
		.map(account => ({
			host: account.host,
			id: account.accountId,
			username: account.username,
			user: account.userCache != null && typeof account.userCache === 'object'
				? account.userCache as Misskey.entities.MeDetailed
				: null,
			token: account.status !== 'invalid' ? account.token ?? null : null,
		}));
}

async function addAccount(host: string, user: Misskey.entities.MeDetailed, token: AccountWithToken['token']) {
	await putAuthBookAccount(host, user, token, { create: true });
	try {
		await store.set('accountTokens', { ...store.s.accountTokens, [host + '/' + user.id]: token });
		await store.set('accountInfos', { ...store.s.accountInfos, [host + '/' + user.id]: user });
		if (!prefer.s.accounts.some(x => x[0] === host && x[1].id === user.id)) {
			prefer.commit('accounts', [...prefer.s.accounts, [host, { id: user.id, username: user.username }]]);
		}
	} catch (err) {
		console.error('Failed to mirror account into legacy storage', err);
	}
}

export async function removeAccount(host: string, id: AccountWithToken['id']) {
	await scrubPreferenceValues(['openaiToken'], {
		account: { server: host, id },
	});
	prefer.reloadProfile();

	const key = authAccountKey(host, id);
	const authBookAvailable = isIdbAvailable();
	const wasCurrent = isAuthBookHydrated() && getCurrentAuthAccountKeySnapshot() === key;
	let authBookError: unknown = null;
	if (authBookAvailable) {
		try {
			await deleteAuthAccount(key, { suppressBootRecovery: wasCurrent });
		} catch (err) {
			authBookError = err;
			console.error('Failed to delete AuthBook account', err);
		}
	}

	const tokens = JSON.parse(JSON.stringify(store.s.accountTokens));
	delete tokens[host + '/' + id];
	const accountInfos = JSON.parse(JSON.stringify(store.s.accountInfos));
	delete accountInfos[host + '/' + id];

	const tokensPromise = store.set('accountTokens', tokens);
	const infosPromise = store.set('accountInfos', accountInfos);

	try {
		prefer.commit('accounts', prefer.s.accounts.filter(x => x[0] !== host || x[1].id !== id));
	} catch (err) {
		console.error(err);
	}

	const results = await Promise.allSettled([tokensPromise, infosPromise]);
	const legacyError = results.find((result): result is PromiseRejectedResult => result.status === 'rejected')?.reason;
	if (legacyError != null) {
		console.error(legacyError);
	}

	if (authBookError != null) throw authBookError;
	if (!isAuthBookHydrated() && legacyError != null) throw legacyError;
}

type AccountFetchFailure = {
	isMisskeyAccountFetchFailure: true;
	code?: string;
	id?: string;
};

function isAccountFetchFailure(value: unknown): value is AccountFetchFailure {
	return typeof value === 'object' && value != null && (value as AccountFetchFailure).isMisskeyAccountFetchFailure === true;
}

function shouldInvalidateAccount(value: unknown): value is AccountFetchFailure {
	return isAccountFetchFailure(value) && (
		value.code === 'AUTHENTICATION_FAILED' ||
		value.code === 'USER_IS_DELETED' ||
		value.code === 'YOUR_ACCOUNT_SUSPENDED' ||
		value.id === 'b0a7f5f8-dc2f-4171-b91f-de88ad238e14' ||
		value.id === 'e5b3b9f0-2b8f-4b9f-9c1f-8c5c1b2e1b1a' ||
		value.id === 'a8c724b3-6e9c-4b46-b1a8-bc3ed6258370'
	);
}

function fetchAccount(token: string, id?: string, forceShowDialog?: boolean): Promise<Misskey.entities.MeDetailed> {
	return new Promise((done, fail) => {
		window.fetch(`${apiUrl}/i`, {
			method: 'POST',
			body: JSON.stringify({
				i: token,
			}),
			headers: {
				'Content-Type': 'application/json',
			},
		})
			.then(res => new Promise<Misskey.entities.MeDetailed | { error: Record<string, any> }>((done2, fail2) => {
				if (res.status >= 500 && res.status < 600) {
					// サーバーエラー(5xx)の場合をrejectとする
					// （認証エラーなど4xxはresolve）
					return fail2(res);
				}
				res.json().then(done2, fail2);
			}))
			.then(async res => {
				if ('error' in res) {
					if (res.error.id === 'a8c724b3-6e9c-4b46-b1a8-bc3ed6258370') {
						// SUSPENDED
						if (forceShowDialog || $i && (token === $i.token || id === $i.id)) {
							await showSuspendedDialog();
						}
					} else if (res.error.id === 'e5b3b9f0-2b8f-4b9f-9c1f-8c5c1b2e1b1a') {
						// USER_IS_DELETED
						// アカウントが削除されている
						if (forceShowDialog || $i && (token === $i.token || id === $i.id)) {
							await alert({
								type: 'error',
								title: i18n.ts.accountDeleted,
								text: i18n.ts.accountDeletedDescription,
							});
						}
					} else if (res.error.id === 'b0a7f5f8-dc2f-4171-b91f-de88ad238e14') {
						// AUTHENTICATION_FAILED
						// トークンが無効化されていたりアカウントが削除されたりしている
						if (forceShowDialog || $i && (token === $i.token || id === $i.id)) {
							await alert({
								type: 'error',
								title: i18n.ts.tokenRevoked,
								text: i18n.ts.tokenRevokedDescription,
							});
						}
					} else {
						await alert({
							type: 'error',
							title: i18n.ts.failedToFetchAccountInformation,
							text: JSON.stringify(res.error),
						});
					}

					fail({
						isMisskeyAccountFetchFailure: true,
						code: typeof res.error.code === 'string' ? res.error.code : undefined,
						id: typeof res.error.id === 'string' ? res.error.id : undefined,
					});
				} else {
					done(res);
				}
			})
			.catch(fail);
	});
}

export function replaceCurrentAccountData(accountData: Misskey.entities.MeDetailed) {
	if (!$i) return;
	if (isAuthBookHydrated()) {
		const existing = getAuthAccountSnapshot(authAccountKey(host, accountData.id));
		if (existing == null || existing.status === 'invalid') return;
	}
	const token = $i.token;
	for (const key of Object.keys($i)) {
		delete $i[key as keyof typeof $i];
	}
	for (const [key, value] of Object.entries(accountData)) {
		($i[key as keyof typeof accountData] as any) = value;
	}
	store.set('accountInfos', { ...store.s.accountInfos, [host + '/' + $i.id]: $i });
	$i.token = token;
	miLocalStorage.setItem('account', JSON.stringify($i));
	void putAuthBookAccount(host, $i, token).catch(err => console.error('Failed to write AuthBook account', err));
}

export function updateCurrentAccount(accountData: Partial<Misskey.entities.MeDetailed>) {
	if (!$i) return;
	if (isAuthBookHydrated()) {
		const existing = getAuthAccountSnapshot(authAccountKey(host, $i.id));
		if (existing == null || existing.status === 'invalid') return;
	}
	for (const [key, value] of Object.entries(accountData)) {
		($i[key as keyof typeof accountData] as any) = value;
	}

	store.set('accountInfos', { ...store.s.accountInfos, [host + '/' + $i.id]: $i });

	miLocalStorage.setItem('account', JSON.stringify($i));
	void putAuthBookAccount(host, $i, $i.token).catch(err => console.error('Failed to write AuthBook account', err));
}

export async function refreshCurrentAccount() {
	if (!$i) return;
	const me = $i;
	return fetchAccount($i.token, $i.id).then(replaceCurrentAccountData).catch(async reason => {
		if (!shouldInvalidateAccount(reason)) return;

		const key = authAccountKey(host, me.id);
		await invalidateAuthAccount(host, me.id, me);

		const nextAccounts = (await getAccounts()).filter(account => (
			account.host === host &&
			authAccountKey(account.host, account.id) !== key &&
			account.token != null
		));

		for (const nextAccount of nextAccounts) {
			if (nextAccount.token == null) continue;
			try {
				await login(nextAccount.token);
				return;
			} catch (err) {
				console.error('Failed to fall back to another account', err);
				if (!shouldInvalidateAccount(err)) return;
				await invalidateAuthAccount(nextAccount.host, nextAccount.id, nextAccount.user ?? undefined);
			}
		}

		if (isAuthBookHydrated()) {
			try {
				await setCurrentAuthAccountKey(null);
			} catch (err) {
				console.error('Failed to clear AuthBook current account', err);
			}
		}
		miLocalStorage.removeItem('account');
		unisonReload('/');
	});
}

export async function login(token: AccountWithToken['token'], redirect?: string) {
	const showing = ref(true);
	const { dispose } = popup(defineAsyncComponent(() => import('@/components/MkWaitingDialog.vue')), {
		success: false,
		showing: showing,
	}, {
		closed: () => dispose(),
	});

	const me = await fetchAccount(token, undefined, true).catch(reason => {
		showing.value = false;
		throw reason;
	});

	miLocalStorage.setItem('account', JSON.stringify({
		...me,
		token,
	}));

	await addAccount(host, me, token);
	await setAuthBookCurrentAccount(host, me.id);
	await setAuthBootRecoverySuppressed(false);

	if (redirect) {
		// 他のタブは再読み込みするだけ
		reloadChannel.postMessage(null);
		// このページはredirectで指定された先に移動
		window.location.href = redirect;
		return;
	}

	unisonReload();
}

export async function switchAccount(host: string, id: string) {
	const account = getAuthAccountSnapshot(authAccountKey(host, id));
	const token = !isAuthBookHydrated()
		? store.s.accountTokens[host + '/' + id]
		: account?.status === 'invalid' ? undefined : account?.token;
	if (token) {
		void login(token).catch(async reason => {
			if (!shouldInvalidateAccount(reason)) return;
			await invalidateAuthAccount(host, id);
			switchAccount(host, id);
		});
	} else {
		const { dispose } = popup(defineAsyncComponent(() => import('@/components/MkSigninDialog.vue')), {}, {
			done: async (res: Misskey.entities.SigninFlowResponse & { finished: true }) => {
				store.set('accountTokens', { ...store.s.accountTokens, [host + '/' + res.id]: res.i });
				login(res.i);
			},
			closed: () => {
				dispose();
			},
		});
	}
}

export async function getAccountMenu(opts: {
	includeCurrentAccount?: boolean;
	withExtraOperation: boolean;
	active?: Misskey.entities.User['id'];
	onChoose?: (account: Misskey.entities.MeDetailed, isRefresh?: boolean) => void;
}) {
	if ($i == null) throw new Error('No current account');
	const me = $i;

	const callback = opts.onChoose;

	function createItem(host: string, id: Misskey.entities.User['id'], username: Misskey.entities.User['username'], account: Misskey.entities.MeDetailed | null | undefined, token: string | null): MenuItem {
		if (account && token != null) {
			return {
				type: 'user' as const,
				user: account,
				active: opts.active != null ? opts.active === id : false,
				action: async () => {
					if (callback) {
						callback(account, false);
						if (token != null) {
							fetchAccount(token, id).then(freshAccount => {
								store.set('accountInfos', { ...store.s.accountInfos, [host + '/' + id]: freshAccount });
								void putAuthBookAccount(host, freshAccount, token).catch(err => console.error('Failed to write AuthBook account', err));
								callback(freshAccount, true);
							}).catch(reason => {
								if (shouldInvalidateAccount(reason)) {
									void invalidateAuthAccount(host, id);
								}
							});
						}
					} else {
						switchAccount(host, id);
					}
				},
			};
		} else if (token != null) {
			return {
				type: 'button' as const,
				text: username,
				active: opts.active != null ? opts.active === id : false,
				action: async () => {
					if (callback) {
						fetchAccount(token, id).then(account => {
							void putAuthBookAccount(host, account, token).catch(err => console.error('Failed to write AuthBook account', err));
							callback(account);
						}).catch(reason => {
							if (shouldInvalidateAccount(reason)) {
								void invalidateAuthAccount(host, id);
							}
						});
					} else {
						switchAccount(host, id);
					}
				},
			};
		} else { // プロファイルを復元した場合などはアカウントのトークンや詳細情報はstoreにキャッシュされていない
			return {
				type: 'button' as const,
				text: username,
				active: opts.active != null ? opts.active === id : false,
				action: async () => {
					const { dispose } = popup(defineAsyncComponent(() => import('@/components/MkSigninDialog.vue')), {
						initialUsername: username,
					}, {
						done: async (res: Misskey.entities.SigninFlowResponse & { finished: true }) => {
							if (callback) {
								fetchAccount(res.i, id).then(account => {
									void addAccount(host, account, res.i).catch(err => console.error('Failed to write account', err));
									callback(account);
								}).catch(reason => {
									if (shouldInvalidateAccount(reason)) {
										void invalidateAuthAccount(host, id);
									}
								});
							} else {
								login(res.i);
							}
						},
						closed: () => {
							dispose();
						},
					});
				},
			};
		}
	}

	const menuItems: MenuItem[] = [];

	// TODO: $iのホストも比較したいけど通常null
	const accountItems = (await getAccounts().then(accounts => accounts.filter(x => x.id !== me.id))).map(a => createItem(a.host, a.id, a.username, a.user, a.token));

	if (opts.withExtraOperation) {
		menuItems.push({
			type: 'link',
			text: i18n.ts.profile,
			to: `/@${$i.username}`,
			avatar: $i,
		}, {
			type: 'divider',
		});

		if (opts.includeCurrentAccount) {
			menuItems.push(createItem(host, $i.id, $i.username, $i, $i.token));
		}

		menuItems.push(...accountItems);

		menuItems.push({
			type: 'parent',
			icon: 'ti ti-plus',
			text: i18n.ts.addAccount,
			children: [{
				text: i18n.ts.existingAccount,
				action: () => {
					getAccountWithSigninDialog().then(res => {
						if (res != null) {
							success();
						}
					});
				},
			}, {
				text: i18n.ts.createAccount,
				action: () => {
					getAccountWithSignupDialog().then(res => {
						if (res != null) {
							switchAccount(host, res.id);
						}
					});
				},
			}],
		}, {
			type: 'link',
			icon: 'ti ti-users',
			text: i18n.ts.manageAccounts,
			to: '/settings/accounts',
		});
	} else {
		if (opts.includeCurrentAccount) {
			menuItems.push(createItem(host, $i.id, $i.username, $i, $i.token));
		}

		menuItems.push(...accountItems);
	}

	return menuItems;
}

export function getAccountWithSigninDialog(): Promise<{ id: string, token: string } | null> {
	return new Promise((resolve) => {
		const { dispose } = popup(defineAsyncComponent(() => import('@/components/MkSigninDialog.vue')), {}, {
			done: async (res: Misskey.entities.SigninFlowResponse & { finished: true }) => {
				const user = await fetchAccount(res.i, res.id, true);
				await addAccount(host, user, res.i);
				resolve({ id: res.id, token: res.i });
			},
			cancelled: () => {
				resolve(null);
			},
			closed: () => {
				dispose();
			},
		});
	});
}

export function getAccountWithSignupDialog(): Promise<{ id: string, token: string } | null> {
	return new Promise((resolve) => {
		const { dispose } = popup(defineAsyncComponent(() => import('@/components/MkSignupDialog.vue')), {}, {
			done: async (res: Misskey.entities.SignupResponse) => {
				const user = JSON.parse(JSON.stringify(res));
				delete user.token;
				await addAccount(host, user, res.token);
				resolve({ id: res.id, token: res.token });
			},
			cancelled: () => {
				resolve(null);
			},
			closed: () => {
				dispose();
			},
		});
	});
}
