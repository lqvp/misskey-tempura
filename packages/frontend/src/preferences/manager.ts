/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { customRef, ref, watch, onScopeDispose } from 'vue';
import { EventEmitter } from 'eventemitter3';
import { host, version } from '@@/js/config.js';
import { LOCAL_ONLY_PREFERENCE_KEYS } from '@@/js/client-storage.js';
import { PREF_DEF } from './def.js';
import type { Ref } from 'vue';
import type { MenuItem } from '@/types/menu.js';
import { genId } from '@/utility/id.js';
import { copyToClipboard } from '@/utility/copy-to-clipboard.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import { deepEqual } from '@/utility/deep-equal.js';
import { deepClone } from '@/utility/clone.js';
import { getClientDeviceId } from '@/utility/logical-clock.js';

// NOTE: 明示的な設定値のひとつとして null もあり得るため、設定が存在しないかどうかを判定する目的で null で比較したり ?? を使ってはいけない

//type DottedToNested<T extends Record<string, any>> = {
//	[K in keyof T as K extends string ? K extends `${infer A}.${infer B}` ? A : K : K]: K extends `${infer A}.${infer B}` ? DottedToNested<{ [key in B]: T[K] }> : T[K];
//};

type PREF = typeof PREF_DEF;
type DefaultValues = {
	[K in keyof PREF]: PREF[K]['default'] extends (...args: any) => infer R ? R : PREF[K]['default'];
};
type ValueOf<K extends keyof PREF> = DefaultValues[K];

type Scope = Partial<{
	server: string | null; // host
	account: string | null; // userId
	device: string | null; // 将来のため
}>;

type ValueMeta = Partial<{
	sync: boolean;
}>;

type PrefRecord<K extends keyof PREF> = [scope: Scope, value: ValueOf<K>, meta: ValueMeta];

type CloudSetQueueRequest = {
	[K in keyof PREF]: {
		key: K;
		scope: Scope;
		value: ValueOf<K>;
		record: PrefRecord<K>;
	}
}[keyof PREF];

type CloudSetQueueState = {
	processing: boolean;
	pending: Map<string, CloudSetQueueRequest>;
};

function parseScope(scope: Scope): {
	server: string | null;
	account: string | null;
	device: string | null;
} {
	return {
		server: scope.server ?? null,
		account: scope.account ?? null,
		device: scope.device ?? null,
	};
}

function makeScope(scope: Partial<{
	server: string | null;
	account: string | null;
	device: string | null;
}>): Scope {
	const c = {} as Scope;
	if (scope.server != null) c.server = scope.server;
	if (scope.account != null) c.account = scope.account;
	if (scope.device != null) c.device = scope.device;
	return c;
}

export function isSameScope(a: Scope, b: Scope): boolean {
	// null と undefined (キー無し) は区別したくないので == で比較
	// eslint-disable-next-line eqeqeq
	return a.server == b.server && a.account == b.account && a.device == b.device;
}

export type PreferencesProfile = {
	id: string;
	version: string;
	type: 'main';
	modifiedAt: number;
	name: string;
	preferences: {
		[K in keyof PREF]: PrefRecord<K>[];
	};
};

export type PossiblyNonNormalizedPreferencesProfile = Omit<PreferencesProfile, 'preferences'> & {
	preferences: Record<string, [scope: Scope, value: any, meta: ValueMeta][]>;
};

export type StorageProvider = {
	load: () => PossiblyNonNormalizedPreferencesProfile | null;
	save: (ctx: { profile: PreferencesProfile; }) => void;
	cloudGetBulk: <K extends keyof PREF>(ctx: { needs: { key: K; scope: Scope; }[] }) => Promise<Partial<Record<K, ValueOf<K>>>>;
	cloudGet: <K extends keyof PREF>(ctx: { key: K; scope: Scope; }) => Promise<{ value: ValueOf<K>; } | null>;
	cloudSet: <K extends keyof PREF>(ctx: { key: K; scope: Scope; value: ValueOf<K>; }) => Promise<void>;
};

type PreferencesDefinitionRecord<Default, T = Default extends (...args: any) => infer R ? R : Default> = {
	default: Default;
	accountDependent?: boolean;
	serverDependent?: boolean;
	mergeStrategy?: (a: T, b: T) => T;
};

export type PreferencesDefinition = Record<string, PreferencesDefinitionRecord<any>>;

type PreferencesManagerEvents = {
	'committed': <K extends keyof PREF>(ctx: {
		key: K;
		value: ValueOf<K>;
		oldValue: ValueOf<K>;
	}) => void;
};

export function definePreferences<T extends Record<string, unknown>>(x: {
	[K in keyof T]: PreferencesDefinitionRecord<T[K]>
}): {
	[K in keyof T]: PreferencesDefinitionRecord<T[K]>
} {
	return x;
}

export function getInitialPrefValue<K extends keyof PREF>(k: K): ValueOf<K> {
	const _default = PREF_DEF[k].default;
	if (typeof _default === 'function') { // factory
		return _default() as ValueOf<K>;
	} else {
		// 参照渡しになるのを防ぐためclone
		return deepClone(_default as unknown as ValueOf<K>);
	}
}

function isAccountDependentKey<K extends keyof PREF>(key: K): boolean {
	return (PREF_DEF as PreferencesDefinition)[key].accountDependent === true;
}

function isServerDependentKey<K extends keyof PREF>(key: K): boolean {
	return (PREF_DEF as PreferencesDefinition)[key].serverDependent === true;
}

function createEmptyProfile(): PossiblyNonNormalizedPreferencesProfile {
	return {
		id: genId(),
		version: version,
		type: 'main',
		modifiedAt: Date.now(),
		name: '',
		preferences: {},
	};
}

function normalizePreferences(preferences: PossiblyNonNormalizedPreferencesProfile['preferences'], account: { id: string } | null): PreferencesProfile['preferences'] {
	const data = {} as Record<string, [scope: Scope, value: any, meta: ValueMeta][]>;
	for (const key in preferences) {
		if (!Object.hasOwn(PREF_DEF, key)) {
			data[key] = preferences[key];
		}
	}
	for (const key in PREF_DEF) {
		const records = preferences[key];
		if (records == null || records.length === 0) {
			const v = getInitialPrefValue(key as keyof typeof PREF_DEF);
			if (isAccountDependentKey(key as keyof typeof PREF_DEF)) {
				data[key] = account ? [[makeScope({}), v, {}], [makeScope({
					server: host,
					account: account.id,
				}), v, {}]] : [[makeScope({}), v, {}]];
			} else if (isServerDependentKey(key as keyof typeof PREF_DEF)) {
				data[key] = [[makeScope({
					server: host,
				}), v, {}]];
			} else {
				data[key] = [[makeScope({}), v, {}]];
			}
			continue;
		} else {
			let normalizedRecords = records;
			if (account && isAccountDependentKey(key as keyof typeof PREF_DEF) && !normalizedRecords.some(([scope]) => parseScope(scope).server === host && parseScope(scope).account === account.id)) {
				normalizedRecords = normalizedRecords.concat([[makeScope({
					server: host,
					account: account.id,
				}), getInitialPrefValue(key as keyof typeof PREF_DEF), {}]]);
			}
			if (account && isServerDependentKey(key as keyof typeof PREF_DEF) && !normalizedRecords.some(([scope]) => parseScope(scope).server === host)) {
				normalizedRecords = normalizedRecords.concat([[makeScope({
					server: host,
				}), getInitialPrefValue(key as keyof typeof PREF_DEF), {}]]);
			}

			if (!normalizedRecords.some(([scope]) => parseScope(scope).account == null)) {
				normalizedRecords = normalizedRecords.concat([[makeScope({}), getInitialPrefValue(key as keyof typeof PREF_DEF), {}]]);
			}

			data[key] = normalizedRecords;
		}
	}

	for (const key in data) {
		if (!LOCAL_ONLY_PREFERENCE_KEYS.has(key)) continue;
		data[key] = data[key].map(record => {
			if (record[2].sync !== true) return record;
			const meta = { ...record[2] };
			delete meta.sync;
			return [record[0], record[1], meta];
		});
	}

	return data as PreferencesProfile['preferences'];
}

// TODO: PreferencesManagerForGuest のような非ログイン専用のクラスを分離すればthis.currentAccountのnullチェックやaccountがnullであるスコープのレコード挿入などが不要になり綺麗になるかもしれない
//       と思ったけど操作アカウントが存在しない場合も考慮する現在の設計の方が汎用的かつ堅牢かもしれない
// NOTE: accountDependentな設定は初期状態であってもアカウントごとのスコープでレコードを作成しておかないと、サーバー同期する際に正しく動作しなくなる
export class PreferencesManager extends EventEmitter<PreferencesManagerEvents> {
	private io: StorageProvider;
	private currentAccount: { id: string } | null;
	public profile: PreferencesProfile;
	public cloudReady: Promise<void>;
	private cloudSetQueues = new Map<string, CloudSetQueueState>();

	/**
	 * static / state の略 (static が予約語のため)
	 */
	public s = {} as {
		[K in keyof PREF]: ValueOf<K>;
	};

	/**
	 * reactive の略
	 */
	public r = {} as {
		[K in keyof PREF]: Ref<ValueOf<K>>;
	};

	constructor(io: StorageProvider, currentAccount: { id: string } | null) {
		super();

		this.io = io;
		this.currentAccount = currentAccount;

		const loadedProfile = this.io.load() ?? createEmptyProfile();
		this.profile = {
			...loadedProfile,
			preferences: normalizePreferences(loadedProfile.preferences, currentAccount),
		};

		const states = this.genStates();

		// apply states
		for (const key in states) {
			(this.s[key as keyof PREF] as any) = states[key as keyof PREF];
			(this.r[key as keyof PREF] as Ref<any>) = ref(this.s[key as keyof PREF]);
		}

		// normalizeの結果変わっていたら保存
		if (!deepEqual(loadedProfile, this.profile)) {
			this.save();
		}

		this.cloudReady = this.fetchCloudValues();

		// TODO: 定期的にクラウドの値をフェッチ
	}

	private rewriteRawState<K extends keyof PREF>(key: K, value: ValueOf<K>) {
		const v = JSON.parse(JSON.stringify(value)); // deep copy 兼 vueのプロキシ解除
		this.r[key].value = this.s[key] = v;
	}

	// クラウド側はkey単位の配列をread-modify-writeするため、scope間でも同じkeyの書き込みは直列化する
	private queueCloudSet<K extends keyof PREF>(key: K, scope: Scope, value: ValueOf<K>, record: PrefRecord<K>) {
		const queueKey = String(key);
		const scopeKey = JSON.stringify(parseScope(scope));
		const state = this.cloudSetQueues.get(queueKey) ?? {
			processing: false,
			pending: new Map(),
		};
		state.pending.set(scopeKey, {
			key,
			scope: JSON.parse(JSON.stringify(scope)),
			value: JSON.parse(JSON.stringify(value)),
			record,
		} as CloudSetQueueRequest);
		this.cloudSetQueues.set(queueKey, state);

		if (!state.processing) {
			state.processing = true;
			void this.processCloudSetQueue(queueKey);
		}
	}

	private cancelQueuedCloudSet<K extends keyof PREF>(key: K, record: PrefRecord<K>) {
		const state = this.cloudSetQueues.get(String(key));
		if (state == null) return;

		for (const [scopeKey, request] of state.pending) {
			if (isSameScope(request.scope, record[0])) {
				state.pending.delete(scopeKey);
			}
		}
	}

	private async processCloudSetQueue(queueKey: string) {
		const state = this.cloudSetQueues.get(queueKey);
		if (state == null) return;

		try {
			while (true) {
				const next = state.pending.entries().next().value;
				if (next == null) break;
				const [scopeKey, request] = next;
				state.pending.delete(scopeKey);

				try {
					await this.io.cloudSet({ key: request.key, scope: request.scope, value: request.value });
				} catch (err) {
					console.error('Failed to sync preference', request.key, err);
				}
			}
		} finally {
			this.cloudSetQueues.delete(queueKey);
		}
	}

	public commit<K extends keyof PREF>(key: K, value: ValueOf<K>) {
		const currentAccount = this.currentAccount; // TSを黙らせるため
		const v = JSON.parse(JSON.stringify(value)); // deep copy 兼 vueのプロキシ解除

		if (deepEqual(this.s[key], v)) {
			if (_DEV_) console.log('(skip) prefer:commit', key, v);
			return;
		}

		if (_DEV_) console.log('prefer:commit', key, v);

		this.rewriteRawState(key, v);

		const record = this.getMatchedRecordOf(key);

		const _save = () => {
			this.save();
			this.emit('committed', {
				key,
				value: v,
				oldValue: this.s[key],
			});
		};

		if (parseScope(record[0]).account == null && isAccountDependentKey(key) && currentAccount != null) {
			this.profile.preferences[key].push([makeScope({
				server: host,
				account: currentAccount.id,
			}), v, {}]);
			_save();
			return;
		}

		if (parseScope(record[0]).server == null && isServerDependentKey(key)) {
			this.profile.preferences[key].push([makeScope({
				server: host,
			}), v, {}]);
			_save();
			return;
		}

		record[1] = v;
		_save();

		if (record[2].sync) {
			this.queueCloudSet(key, record[0], v, record);
		}
	}

	public commitDevice<K extends keyof PREF>(key: K, value: ValueOf<K>) {
		const v = JSON.parse(JSON.stringify(value));
		const deviceScope = makeScope({
			server: host,
			account: this.currentAccount?.id ?? null,
			device: getClientDeviceId(),
		});
		const existing = this.findRecordByScope(key, deviceScope);
		const oldValue = this.s[key];
		if (existing != null) {
			existing[1] = v;
		} else {
			this.profile.preferences[key].push([deviceScope, v, {}]);
		}
		this.rewriteRawState(key, v);
		this.save();
		this.emit('committed', {
			key,
			value: v,
			oldValue,
		});
	}

	/**
	 * 特定のキーの、簡易的なcomputed refを作ります
	 * 主にvue上で設定コントロールのmodelとして使う用
	 */
	public model<K extends keyof PREF, V = ValueOf<K>>(
		key: K,
	): Ref<V>;
	public model<K extends keyof PREF, V extends Exclude<any, ValueOf<K>>>(
		key: K,
		getter: (v: ValueOf<K>) => V,
		setter: (v: V) => ValueOf<K>,
	): Ref<V>;

	public model<K extends keyof PREF, V>(
		key: K,
		getter?: (v: ValueOf<K>) => V,
		setter?: (v: V) => ValueOf<K>,
	): Ref<V> {
		return customRef<V>((track, trigger) => {
			const watchStop = watch(this.r[key], () => {
				trigger();
			});

			onScopeDispose(() => {
				watchStop();
			}, true);

			return {
				get: () => {
					track();
					return (getter != null ? getter(this.s[key]) : this.s[key]) as V;
				},
				set: (value) => {
					const val = setter != null ? setter(value) : value;
					this.commit(key, val as ValueOf<K>);
				},
			};
		});
	}

	private genStates() {
		const states = {} as { [K in keyof PREF]: ValueOf<K> };
		for (const _key in PREF_DEF) {
			const key = _key as keyof PREF;
			const record = this.getMatchedRecordOf(key);
			(states[key] as any) = record[1];
		}

		return states;
	}

	private async fetchCloudValues() {
		if (this.currentAccount == null) return;

		const needs = [] as {
			key: keyof PREF;
			scope: Scope;
			record: PrefRecord<keyof PREF>;
			valueAtFetch: ValueOf<keyof PREF>;
		}[];
		for (const _key in PREF_DEF) {
			const key = _key as keyof PREF;
			const record = this.getMatchedRecordOf(key);
			if (record[2].sync) {
				needs.push({
					key,
					scope: record[0],
					record,
					valueAtFetch: JSON.parse(JSON.stringify(record[1])),
				});
			}
		}

		let cloudValues: Partial<Record<keyof PREF, any>>;
		try {
			cloudValues = await this.io.cloudGetBulk({ needs });
		} catch (err) {
			console.warn('Failed to fetch cloud preference values', err);
			return;
		}

		let changed = false;
		for (const need of needs) {
			const { key, record } = need;
			if (!Object.hasOwn(cloudValues, key) || cloudValues[key] === undefined) continue;
			if (this.getMatchedRecordOf(key) !== record || !record[2].sync) continue;
			if (!deepEqual(record[1], need.valueAtFetch)) continue;

			const cloudValue = cloudValues[key];
			if (!deepEqual(cloudValue, record[1])) {
				this.rewriteRawState(key, cloudValue);
				record[1] = cloudValue;
				changed = true;
				if (_DEV_) console.log('cloud fetched', key, cloudValue);
			}
		}

		if (changed) this.save();
		if (_DEV_) console.log('cloud fetch completed');
	}

	public save() {
		this.profile.modifiedAt = Date.now();
		this.profile.version = version;
		this.io.save({ profile: this.profile });
	}

	private findRecordByScope<K extends keyof PREF>(key: K, targetScope: Scope): PrefRecord<K> | undefined {
		return this.profile.preferences[key].find(([scope]) => isSameScope(scope, targetScope));
	}

	public getMatchedRecordOf<K extends keyof PREF>(key: K): PrefRecord<K> {
		const currentAccount = this.currentAccount; // TSを黙らせるため
		const deviceId = getClientDeviceId();

		const records = this.profile.preferences[key];
		const parsedRecords = records.map(record => [record, parseScope(record[0])] as const);
		const findByScope = (predicate: (scope: ReturnType<typeof parseScope>) => boolean) =>
			parsedRecords.find(([, scope]) => predicate(scope))?.[0];

		if (currentAccount == null) {
			const record = findByScope(scope =>
				scope.server === host && scope.account == null && scope.device === deviceId,
			) ?? findByScope(scope =>
				scope.server === host && scope.account == null && scope.device == null,
			) ?? findByScope(scope =>
				scope.server == null && scope.account == null && scope.device === deviceId,
			) ?? findByScope(scope =>
				scope.server == null && scope.account == null && scope.device == null,
			);

			// 設計上あり得ないけどTSに怒られるため
			if (record == null) throw new Error(`no record found for key: ${key}`);

			return record;
		}

		const record = findByScope(scope =>
			scope.server === host && scope.account === currentAccount.id && scope.device === deviceId,
		) ?? findByScope(scope =>
			scope.server === host && scope.account === currentAccount.id && scope.device == null,
		) ?? findByScope(scope =>
			scope.server === host && scope.account == null && scope.device === deviceId,
		) ?? findByScope(scope =>
			scope.server === host && scope.account == null && scope.device == null,
		) ?? findByScope(scope =>
			scope.server == null && scope.account == null && scope.device === deviceId,
		) ?? findByScope(scope =>
			scope.server == null && scope.account == null && scope.device == null,
		);

		// 設計上あり得ないけどTSに怒られるため
		if (record == null) throw new Error(`no record found for key: ${key}`);

		return record;
	}

	public isAccountOverrided<K extends keyof PREF>(key: K): boolean {
		const currentAccount = this.currentAccount; // TSを黙らせるため
		if (currentAccount == null) return false;
		return this.profile.preferences[key].some(([scope, v]) => parseScope(scope).server === host && parseScope(scope).account === currentAccount.id);
	}

	public setAccountOverride<K extends keyof PREF>(key: K) {
		const currentAccount = this.currentAccount; // TSを黙らせるため
		if (currentAccount == null) return;
		if (isAccountDependentKey(key)) throw new Error('already account-dependent');
		if (this.isAccountOverrided(key)) return;

		const records = this.profile.preferences[key];
		records.push([makeScope({
			server: host,
			account: currentAccount.id,
		}), this.s[key], {}]);

		this.save();
	}

	public clearAccountOverride<K extends keyof PREF>(key: K) {
		const currentAccount = this.currentAccount; // TSを黙らせるため
		if (currentAccount == null) return;
		if (isAccountDependentKey(key)) throw new Error('cannot clear override for this account-dependent property');

		const records = this.profile.preferences[key];

		const index = records.findIndex(([scope, v]) => parseScope(scope).server === host && parseScope(scope).account === currentAccount.id);
		if (index === -1) return;

		this.cancelQueuedCloudSet(key, records[index]);
		records.splice(index, 1);

		this.rewriteRawState(key, this.getMatchedRecordOf(key)[1]);

		this.save();
	}

	public deleteScopedValues<K extends keyof PREF>(key: K, targetScopes: Scope[]): boolean {
		const records = this.profile.preferences[key];
		let changed = false;

		for (let i = records.length - 1; i >= 0; i--) {
			const record = records[i];
			if (!targetScopes.some(scope => isSameScope(record[0], scope))) continue;
			this.cancelQueuedCloudSet(key, record);
			records.splice(i, 1);
			changed = true;
		}
		if (!changed) return false;

		if (!records.some(([scope]) => parseScope(scope).account == null)) {
			records.push([{}, getInitialPrefValue(key), {}]);
		}

		const oldValue = this.s[key];
		this.rewriteRawState(key, this.getMatchedRecordOf(key)[1]);
		this.save();
		this.emit('committed', {
			key,
			value: this.s[key],
			oldValue,
		});
		return true;
	}

	public isSyncEnabled<K extends keyof PREF>(key: K): boolean {
		return this.getMatchedRecordOf(key)[2].sync ?? false;
	}

	public async enableSync<K extends keyof PREF>(key: K): Promise<{ enabled: boolean; } | null> {
		if (LOCAL_ONLY_PREFERENCE_KEYS.has(key)) return { enabled: false };
		if (this.isSyncEnabled(key)) return Promise.resolve(null);

		// undefined ... cancel
		async function resolveConflict(local: ValueOf<K>, remote: ValueOf<K>): Promise<ValueOf<K> | undefined> {
			const merge = (PREF_DEF as PreferencesDefinition)[key].mergeStrategy;
			let mergedValue: ValueOf<K> | undefined = undefined; // null と区別したいため
			try {
				if (merge != null) mergedValue = merge(local, remote);
			} catch (_) {
				// nop
			}
			const { canceled, result: choice } = await os.select({
				title: i18n.ts.preferenceSyncConflictTitle,
				text: i18n.ts.preferenceSyncConflictText,
				items: [...(mergedValue !== undefined ? [{
					label: i18n.ts.preferenceSyncConflictChoiceMerge,
					value: 'merge' as const,
				}] : []), {
					label: i18n.ts.preferenceSyncConflictChoiceServer,
					value: 'remote' as const,
				}, {
					label: i18n.ts.preferenceSyncConflictChoiceDevice,
					value: 'local' as const,
				}, {
					label: i18n.ts.preferenceSyncConflictChoiceCancel,
					value: null,
				}],
				default: mergedValue !== undefined ? 'merge' : 'remote',
			});
			if (canceled || choice == null) return undefined;

			if (choice === 'remote') {
				return remote;
			} else if (choice === 'local') {
				return local;
			} else if (choice === 'merge') {
				return mergedValue!;
			} else { // TSを黙らすため
				return undefined;
			}
		}

		const record = this.getMatchedRecordOf(key);

		let newValue = record[1];

		const existing = await this.io.cloudGet({ key, scope: record[0] });
		if (existing != null && !deepEqual(record[1], existing.value)) {
			const resolvedValue = await resolveConflict(record[1], existing.value);
			if (resolvedValue === undefined) return { enabled: false }; // canceled
			newValue = resolvedValue;
		}

		this.commit(key, newValue);
		const committedRecord = this.getMatchedRecordOf(key);
		const targetScope = deepClone(committedRecord[0]);

		const done = os.waiting();

		try {
			await this.io.cloudSet({ key, scope: targetScope, value: newValue });
		} catch (err) {
			done();

			os.alert({
				type: 'error',
				title: i18n.ts.somethingHappened,
			});

			console.error(err);

			return { enabled: false };
		}

		done({ success: true });

		const targetRecord = this.findRecordByScope(key, targetScope);
		if (targetRecord == null || !deepEqual(targetRecord[1], newValue)) {
			os.alert({
				type: 'error',
				title: i18n.ts.somethingHappened,
			});
			return { enabled: false };
		}

		targetRecord[2].sync = true;
		this.save();

		return { enabled: true };
	}

	public disableSync<K extends keyof PREF>(key: K) {
		if (!this.isSyncEnabled(key)) return;

		const record = this.getMatchedRecordOf(key);
		this.cancelQueuedCloudSet(key, record);
		delete record[2].sync;
		this.save();
	}

	public renameProfile(name: string) {
		this.profile.name = name;
		// TODO: バックアップのキーが名前ベースであることを考えると名前=IDであるから、idも再生成する方が自然かもしれない
		// (将来名前ではなくIDをキーにするようになったとした場合、名前を変えたのにバックアップのキーが変わらないことになってしまう)
		this.save();
	}

	public reloadProfile() {
		const newProfile = this.io.load();
		if (newProfile == null) return;

		this.profile = {
			...newProfile,
			preferences: normalizePreferences(newProfile.preferences, this.currentAccount),
		};
		const states = this.genStates();
		for (const _key in states) {
			const key = _key as keyof PREF;
			this.rewriteRawState(key, states[key]);
		}

		this.fetchCloudValues();
	}

	public getPerPrefMenu<K extends keyof PREF>(key: K): MenuItem[] {
		const overrideByAccount = ref(this.isAccountOverrided(key));
		watch(overrideByAccount, () => {
			if (overrideByAccount.value) {
				this.setAccountOverride(key);
			} else {
				this.clearAccountOverride(key);
			}
		});

		const sync = ref(this.isSyncEnabled(key));
		watch(sync, () => {
			if (sync.value) {
				this.enableSync(key).then((res) => {
					if (res == null) return;
					if (!res.enabled) sync.value = false;
				});
			} else {
				this.disableSync(key);
			}
		});

		const menu: MenuItem[] = [{
			icon: 'ti ti-copy',
			text: i18n.ts.copyPreferenceId,
			action: () => {
				copyToClipboard(key);
			},
		}, {
			icon: 'ti ti-refresh',
			text: i18n.ts.resetToDefaultValue,
			danger: true,
			action: () => {
				this.commit(key, getInitialPrefValue(key));
			},
		}, {
			type: 'divider',
		}, {
			type: 'switch',
			icon: 'ti ti-user-cog',
			text: i18n.ts.overrideByAccount,
			ref: overrideByAccount,
		}];

		if (!LOCAL_ONLY_PREFERENCE_KEYS.has(key)) {
			menu.push({
				type: 'switch',
				icon: 'ti ti-cloud-cog',
				text: i18n.ts.syncBetweenDevices,
				ref: sync,
			});
		}

		return menu;
	}
}
