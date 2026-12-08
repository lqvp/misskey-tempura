/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { host } from '@@/js/config.js';
import { createVisibilityAwareInterval } from '@@/js/interval.js';
import { LOCAL_ONLY_PREFERENCE_KEYS } from '@@/js/client-storage.js';
import * as Misskey from 'misskey-js';
import type { StorageProvider } from '@/preferences/manager.js';
import { cloudBackup, scrubLocalOnlyCloudBackups } from '@/preferences/utility.js';
import { miLocalStorage } from '@/local-storage.js';
import { isSameScope, PreferencesManager } from '@/preferences/manager.js';
import { store } from '@/store.js';
import { $i } from '@/i.js';
import { TypedBroadcastChannel as BroadcastChannel } from '@/utility/typed-broadcast-channel.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { normalizePostFormActions } from '@/utility/post-form.js';
import { normalizeNoteFooterActions } from '@/utility/note-footer.js';
import { TAB_ID } from '@/tab-id.js';
import {
	getPreferenceProfileSnapshot,
	isPreferenceWorkspaceHydrated,
	savePreferenceProfileSnapshot,
} from '@/client-storage/preferences.js';

// クラウド同期用グループ名
const syncGroup = 'default';

const io: StorageProvider = {
	load: () => {
		if (isPreferenceWorkspaceHydrated()) {
			return getPreferenceProfileSnapshot();
		}

		const savedProfileRaw = miLocalStorage.getItem('preferences');
		if (savedProfileRaw == null) {
			return null;
		} else {
			return JSON.parse(savedProfileRaw);
		}
	},

	save: (ctx) => {
		if (isPreferenceWorkspaceHydrated()) {
			savePreferenceProfileSnapshot(ctx.profile);
		} else {
			miLocalStorage.setItem('preferences', JSON.stringify(ctx.profile));
		}
	},

	cloudGet: async (ctx) => {
		// TODO: この取得方法だとアカウントが変わると保存場所も変わってしまうので改修する
		// 例えば複数アカウントある場合でも設定値を保存するための「プライマリアカウント」を設定できるようにするとか
		try {
			const cloudData = await misskeyApi<'i/registry/get', Misskey.Endpoints['i/registry/get']['req'], [any, any][]>(
				'i/registry/get',
				{
					scope: ['client', 'preferences', 'sync'],
					key: syncGroup + ':' + ctx.key,
				},
			);
			const target = cloudData.find(([scope]) => isSameScope(scope, ctx.scope));
			if (target == null) return null;
			return {
				value: target[1],
			};
		} catch (err: any) {
			if (err.code === 'NO_SUCH_KEY') { // TODO: いちいちエラーキャッチするのは面倒なのでキーが無くてもエラーにならない maybe-get のようなエンドポイントをバックエンドに実装する
				return null;
			} else {
				throw err;
			}
		}
	},

	cloudSet: async (ctx) => {
		for (let attempt = 0; attempt < 3; attempt++) {
			let cloudData: [any, any][] = [];
			let expectedRevision: number | null = null;
			let useLegacyReadModifyWrite = false;
			try {
				const current = await misskeyApi<'i/registry/get-detail', Misskey.Endpoints['i/registry/get-detail']['req'], Misskey.Endpoints['i/registry/get-detail']['res'] & { value: [any, any][] }>(
					'i/registry/get-detail',
					{
						scope: ['client', 'preferences', 'sync'],
						key: syncGroup + ':' + ctx.key,
					},
				);
				cloudData = current.value;
				expectedRevision = current.revision;
			} catch (err: any) {
				if (err.code === 'UNKNOWN_API_ENDPOINT') {
					useLegacyReadModifyWrite = true;
					try {
						cloudData = await misskeyApi<'i/registry/get', Misskey.Endpoints['i/registry/get']['req'], [any, any][]>(
							'i/registry/get',
							{
								scope: ['client', 'preferences', 'sync'],
								key: syncGroup + ':' + ctx.key,
							},
						);
					} catch (legacyErr: any) {
						if (legacyErr.code !== 'NO_SUCH_KEY') throw legacyErr;
					}
				} else if (err.code !== 'NO_SUCH_KEY') {
					throw err;
				}
			}

			const i = cloudData.findIndex(([scope]) => isSameScope(scope, ctx.scope));

			if (i === -1) {
				cloudData.push([ctx.scope, ctx.value]);
			} else {
				cloudData[i] = [ctx.scope, ctx.value];
			}

			try {
				await misskeyApi('i/registry/set', {
					scope: ['client', 'preferences', 'sync'],
					key: syncGroup + ':' + ctx.key,
					value: cloudData,
					expectedRevision: useLegacyReadModifyWrite ? undefined : expectedRevision,
				});
				return;
			} catch (err: any) {
				if (err.code !== 'REGISTRY_CONFLICT') throw err;
			}
		}

		throw new Error('preference cloud sync conflict retry limit exceeded');
	},

	cloudGetBulk: async (ctx) => {
		// TODO: 値の取得を1つのリクエストで済ませたい(バックエンド側でAPIの新設が必要)
		const fetchings = ctx.needs.map(need => io.cloudGet(need).then(res => [need.key, res] as const));
		const cloudDatas = await Promise.all(fetchings);

		const res = {} as Partial<Record<string, any>>;
		for (const cloudData of cloudDatas) {
			if (cloudData[1] != null) {
				res[cloudData[0]] = cloudData[1].value;
			}
		}

		return res;
	},
};

export const prefer = new PreferencesManager(io, $i);

async function removeLocalOnlyCloudValues(): Promise<void> {
	if ($i == null) return;
	const cleanupKey = `localOnlyPreferenceCloudValuesRemovedV2:${host}/${$i.id}` as const;
	if (miLocalStorage.getItem(cleanupKey) === 'true') return;

	try {
		await Promise.all([...LOCAL_ONLY_PREFERENCE_KEYS].map(key =>
			misskeyApi('i/registry/remove', {
				scope: ['client', 'preferences', 'sync'],
				key: `${syncGroup}:${key}`,
			}).catch(err => {
				if ((err as { code?: string }).code === 'NO_SUCH_KEY') return;
				throw err;
			}),
		));
		await scrubLocalOnlyCloudBackups();
		miLocalStorage.setItem(cleanupKey, 'true');
	} catch (err) {
		console.error('Failed to remove local-only preference cloud values', err);
	}
}

void removeLocalOnlyCloudValues();

function sanitizeActionPreferences() {
	const normalizedPostFormActions = normalizePostFormActions(prefer.s.postFormActions);
	if (
		normalizedPostFormActions.length !== prefer.s.postFormActions.length ||
		normalizedPostFormActions.some((action, index) => action !== prefer.s.postFormActions[index])
	) {
		prefer.commit('postFormActions', normalizedPostFormActions);
	}

	const normalizedNoteFooterActions = normalizeNoteFooterActions(prefer.s.noteFooterActions);
	if (
		normalizedNoteFooterActions.length !== prefer.s.noteFooterActions.length ||
		normalizedNoteFooterActions.some((action, index) => action !== prefer.s.noteFooterActions[index])
	) {
		prefer.commit('noteFooterActions', normalizedNoteFooterActions);
	}
}

sanitizeActionPreferences();

//#region タブ間同期
let latestPreferencesUpdate: {
	tabId: string;
	timestamp: number;
} | null = null;

const preferencesChannel = new BroadcastChannel<{
	type: 'preferencesUpdate';
	tabId: string;
	timestamp: number;
}>('preferences');

prefer.on('committed', () => {
	latestPreferencesUpdate = {
		tabId: TAB_ID,
		timestamp: Date.now(),
	};
	preferencesChannel.postMessage({
		type: 'preferencesUpdate',
		tabId: TAB_ID,
		timestamp: latestPreferencesUpdate.timestamp,
	});
});

preferencesChannel.addEventListener('message', (ev) => {
	const msg = ev.data;
	if (msg.type === 'preferencesUpdate') {
		if (msg.tabId === TAB_ID) return;
		if (latestPreferencesUpdate != null) {
			if (msg.timestamp <= latestPreferencesUpdate.timestamp) return;
		}
		prefer.reloadProfile();
		sanitizeActionPreferences();
		if (_DEV_) console.log('prefer:received update from other tab');
		latestPreferencesUpdate = {
			tabId: msg.tabId,
			timestamp: msg.timestamp,
		};
	}
});

const preferenceWorkspaceChannel = new BroadcastChannel<{
	type: 'replace';
}>('client-storage-preferences');

preferenceWorkspaceChannel.addEventListener('message', (ev) => {
	if (ev.data.type !== 'replace') return;
	prefer.reloadProfile();
	sanitizeActionPreferences();
});
//#endregion

//#region 定期クラウドバックアップ
let latestBackupAt = 0;

// documentが非表示の間は実行されない (同期されていない古い値がバックアップされるのを防ぐ意味もある)
createVisibilityAwareInterval(() => {
	if ($i == null) return;
	if (!store.s.enablePreferencesAutoCloudBackup) return;
	if (prefer.profile.modifiedAt <= latestBackupAt) return;

	cloudBackup().then(() => {
		latestBackupAt = Date.now();
	}).catch(err => {
		console.error('Failed to backup preferences automatically', err);
	});
}, 1000 * 60 * 3);
//#endregion

if (_DEV_) {
	(window as any).prefer = prefer;
	(window as any).cloudBackup = cloudBackup;
}
