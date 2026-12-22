/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ref } from 'vue';
import { compareVersions } from 'compare-versions';
import { isSafeMode } from '@@/js/config.js';
import * as Misskey from 'misskey-js';
import type { Parser, Interpreter, values, utils as utils_TypeReferenceOnly } from '@syuilo/aiscript';
import type { FormWithDefault } from '@/utility/form.js';
import { genId } from '@/utility/id.js';
import { deepClone } from '@/utility/clone.js';
import { store } from '@/store.js';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';

export type ServerExtensionPluginOrigin = {
	id: string;
	version: string;
	updatedAt: string;
};

export type Plugin = {
	installId: string;
	name: string;
	active: boolean;
	config?: FormWithDefault;
	configData: Record<string, any>;
	src: string | null;
	version: string;
	author?: string;
	description?: string;
	permissions?: (typeof Misskey.permissions)[number][];
	serverExtension?: ServerExtensionPluginOrigin;
};

export type AiScriptPluginMeta = {
	name: string;
	version: string;
	author: string;
	description?: string;
	permissions?: (typeof Misskey.permissions)[number][];
	config?: Record<string, any>;
};

let _parser: Parser | null = null;

async function getParser(): Promise<Parser> {
	const { Parser } = await import('@syuilo/aiscript');
	_parser ??= new Parser();
	return _parser;
}

export function isSupportedAiScriptVersion(version: string): boolean {
	try {
		return (compareVersions(version, '0.12.0') >= 0);
	} catch (_) {
		return false;
	}
}

export async function parsePluginMeta(code: string): Promise<AiScriptPluginMeta> {
	if (!code) {
		throw new Error('code is required');
	}

	const { Interpreter, utils } = await import('@syuilo/aiscript');

	const lv = utils.getLangVersion(code);
	if (lv == null) {
		throw new Error('No language version annotation found');
	} else if (!isSupportedAiScriptVersion(lv)) {
		throw new Error(`Aiscript version '${lv}' is not supported`);
	}

	let ast;
	try {
		const parser = await getParser();
		ast = parser.parse(code);
	} catch (_) {
		throw new Error('Aiscript syntax error');
	}

	const meta = Interpreter.collectMetadata(ast);
	if (meta == null) {
		throw new Error('Meta block not found');
	}

	const metadata = meta.get(null);
	if (metadata == null || typeof metadata !== 'object' || Array.isArray(metadata)) {
		throw new Error('Metadata not found or invalid');
	}

	const { name, version, author, description, permissions, config } = metadata;

	if (name == null || version == null || author == null) {
		throw new Error('Required property not found');
	}

	return {
		name: name as string,
		version: version as string,
		author: author as string,
		description: description as string | undefined,
		permissions: permissions as (typeof Misskey.permissions)[number][] | undefined,
		config: config as Record<string, any> | undefined,
	};
}

type PluginPermission = (typeof Misskey.permissions)[number];

function normalizePluginPermissions(permissions: PluginPermission[] | undefined): PluginPermission[] {
	return [...(permissions ?? [])].sort() as PluginPermission[];
}

function samePluginPermissions(a: PluginPermission[] | undefined, b: PluginPermission[] | undefined): boolean {
	const normalizedA = normalizePluginPermissions(a);
	const normalizedB = normalizePluginPermissions(b);
	return normalizedA.length === normalizedB.length && normalizedA.every((permission, index) => permission === normalizedB[index]);
}

export class PluginAuthorizationCanceledError extends Error {
	constructor() {
		super('Plugin authorization was canceled');
		this.name = 'PluginAuthorizationCanceledError';
	}
}

function setPluginToken(installId: string, token: string, permissions: PluginPermission[] | undefined, approvedVersion: string | null): void {
	store.set('pluginTokens', {
		...store.s.pluginTokens,
		[installId]: token,
	});
	store.set('pluginTokenPermissions', {
		...store.s.pluginTokenPermissions,
		[installId]: normalizePluginPermissions(permissions),
	});
	const approvedVersions = { ...store.s.pluginTokenApprovedVersions };
	if (approvedVersion == null) {
		delete approvedVersions[installId];
	} else {
		approvedVersions[installId] = approvedVersion;
	}
	store.set('pluginTokenApprovedVersions', approvedVersions);
}

function setPluginTokenApprovedVersion(installId: string, approvedVersion: string): void {
	store.set('pluginTokenApprovedVersions', {
		...store.s.pluginTokenApprovedVersions,
		[installId]: approvedVersion,
	});
}

function deletePluginToken(installId: string): void {
	const pluginTokens = { ...store.s.pluginTokens };
	delete pluginTokens[installId];
	store.set('pluginTokens', pluginTokens);

	const pluginTokenPermissions = { ...store.s.pluginTokenPermissions };
	delete pluginTokenPermissions[installId];
	store.set('pluginTokenPermissions', pluginTokenPermissions);

	const approvedVersions = { ...store.s.pluginTokenApprovedVersions };
	delete approvedVersions[installId];
	store.set('pluginTokenApprovedVersions', approvedVersions);
}

function restorePluginToken(installId: string, token: string | null, permissions: PluginPermission[] | null, approvedVersion: string | null): void {
	const pluginTokens = { ...store.s.pluginTokens };
	if (token == null) {
		delete pluginTokens[installId];
	} else {
		pluginTokens[installId] = token;
	}
	store.set('pluginTokens', pluginTokens);

	const pluginTokenPermissions = { ...store.s.pluginTokenPermissions };
	if (permissions == null) {
		delete pluginTokenPermissions[installId];
	} else {
		pluginTokenPermissions[installId] = permissions;
	}
	store.set('pluginTokenPermissions', pluginTokenPermissions);

	const approvedVersions = { ...store.s.pluginTokenApprovedVersions };
	if (approvedVersion == null) {
		delete approvedVersions[installId];
	} else {
		approvedVersions[installId] = approvedVersion;
	}
	store.set('pluginTokenApprovedVersions', approvedVersions);
}

async function revokeToken(token: string): Promise<boolean> {
	try {
		await misskeyApi('i/revoke-token', { token });
		return true;
	} catch (error) {
		console.error('Failed to revoke the old plugin token:', error);
		return false;
	}
}

function addPendingTokenRevocation(token: string): void {
	const pending = store.s.pendingTokenRevocations ?? [];
	if (pending.includes(token)) return;
	store.set('pendingTokenRevocations', pending.concat(token));
}

async function revokeTokenOrQueue(token: string): Promise<boolean> {
	const revoked = await revokeToken(token);
	if (!revoked) addPendingTokenRevocation(token);
	return revoked;
}

let pendingRevocationFlush: Promise<void> | null = null;

export function flushPendingTokenRevocations(): Promise<void> {
	if (pendingRevocationFlush != null) return pendingRevocationFlush;
	pendingRevocationFlush = (async () => {
		const pending = [...(store.s.pendingTokenRevocations ?? [])];
		if (pending.length === 0) return;

		const remaining: string[] = [];
		for (const token of pending) {
			if (!(await revokeToken(token))) remaining.push(token);
		}

		const current = store.s.pendingTokenRevocations ?? [];
		const addedDuringFlush = current.filter(token => !pending.includes(token));
		store.set('pendingTokenRevocations', addedDuringFlush.concat(remaining));
	})().finally(() => {
		pendingRevocationFlush = null;
	});
	return pendingRevocationFlush;
}

function hasValidServerExtensionPluginToken(plugin: Plugin): boolean {
	if (plugin.permissions == null || plugin.permissions.length === 0) return true;
	if (!Object.hasOwn(store.s.pluginTokens, plugin.installId)) return false;

	const approvedPermissions = store.s.pluginTokenPermissions[plugin.installId];
	if (approvedPermissions == null) return false;
	const normalizedApproved = normalizePluginPermissions(approvedPermissions);
	const normalizedDeclared = normalizePluginPermissions(plugin.permissions);
	// 利用者が選んだ権限が宣言の範囲内であることを確認する（宣言より多い権限は承認済みとみなさない）
	if (!normalizedApproved.every(permission => normalizedDeclared.includes(permission))) return false;

	if (plugin.serverExtension == null) return true;
	return store.s.pluginTokenApprovedVersions[plugin.installId] === plugin.serverExtension.updatedAt;
}

function getPluginExecutionToken(plugin: Plugin): string | undefined {
	if (plugin.serverExtension == null) return store.s.pluginTokens[plugin.installId];
	if (plugin.permissions == null || plugin.permissions.length === 0) return undefined;
	if (!hasValidServerExtensionPluginToken(plugin)) return undefined;
	return store.s.pluginTokens[plugin.installId];
}

function canOpenPluginAuthorizationDialog(): boolean {
	return window.document.getElementById('misskey_app')?.hasChildNodes() === true;
}

async function cleanupPluginTokenAfterRemoval(installId: string): Promise<void> {
	if (!Object.hasOwn(store.s.pluginTokens, installId)) return;
	const token = store.s.pluginTokens[installId];
	deletePluginToken(installId);
	await revokeTokenOrQueue(token);
}

export async function authorizePlugin(plugin: Plugin, force = false) {
	if (plugin.serverExtension != null && (plugin.permissions == null || plugin.permissions.length === 0)) {
		// 権限を宣言しないサーバー提供プラグインにはトークンを渡さない。
		// 以前の権限で発行したトークンが残っていれば片付ける。
		await cleanupPluginTokenAfterRemoval(plugin.installId);
		return;
	}
	if (plugin.permissions == null || plugin.permissions.length === 0) return;

	let replacedToken: string | null = null;
	if (!force && Object.hasOwn(store.s.pluginTokens, plugin.installId)) {
		if (plugin.serverExtension == null) return;
		if (hasValidServerExtensionPluginToken(plugin)) return;
		replacedToken = store.s.pluginTokens[plugin.installId];
	}

	const { token, permissions: grantedPermissions } = await new Promise<{ token: string; permissions: PluginPermission[] }>((res, rej) => {
		let dispose: (() => void) | null = null;
		let accepted = false;
		os.popupAsyncWithDialog(import('@/components/MkTokenGenerateWindow.vue').then(x => x.default), {
			title: i18n.ts.tokenRequested,
			information: i18n.ts.pluginTokenRequestedDescription,
			initialName: plugin.name,
			initialPermissions: plugin.permissions as typeof Misskey.permissions[number][],
		}, {
			done: async result => {
				accepted = true;
				try {
					const { name, permissions } = result;
					const { token } = await misskeyApi('miauth/gen-token', {
						session: null,
						name: name,
						permission: permissions,
					});
					res({ token, permissions: permissions as PluginPermission[] });
				} catch (error) {
					rej(error);
				}
			},
			closed: () => {
				dispose?.();
				if (!accepted) rej(new PluginAuthorizationCanceledError());
			},
		}).then(d => dispose = d.dispose, err => rej(err));
	});

	setPluginToken(plugin.installId, token, grantedPermissions, plugin.serverExtension?.updatedAt ?? null);
	if (replacedToken != null && replacedToken !== token) {
		await revokeTokenOrQueue(replacedToken);
	}
}

export async function installPlugin(code: string, meta?: AiScriptPluginMeta, serverExtension?: ServerExtensionPluginOrigin) {
	if (!code) return;

	let realMeta: AiScriptPluginMeta;
	if (!meta) {
		realMeta = await parsePluginMeta(code);
	} else {
		realMeta = meta;
	}

	if (prefer.s.plugins.some(x => x.name === realMeta.name)) {
		throw new Error('Plugin already installed');
	}

	const installId = genId();

	const plugin = {
		...realMeta,
		config: realMeta.config ?? {},
		installId,
		active: true,
		configData: {},
		src: code,
		serverExtension,
	};

	prefer.commit('plugins', prefer.s.plugins.concat(plugin));

	try {
		await authorizePlugin(plugin);
	} catch (error) {
		prefer.commit('plugins', prefer.s.plugins.filter(x => x.installId !== installId));
		await cleanupPluginTokenAfterRemoval(installId);
		throw error;
	}

	await launchPlugin(installId);
}

export type UpdateServerProvidedPluginResult = {
	revocationPending: boolean;
};

export async function updateServerProvidedPlugin(plugin: Plugin, extension: ServerExtensionPluginOrigin & { source: string }): Promise<UpdateServerProvidedPluginResult> {
	if (isSafeMode) {
		throw new Error('Cannot update server-provided plugins in safe mode');
	}

	const realMeta = await parsePluginMeta(extension.source);

	if (prefer.s.plugins.some(x => x.installId !== plugin.installId && x.name === realMeta.name)) {
		throw new Error('Plugin already installed');
	}

	const installId = plugin.installId;
	const initialPlugin = prefer.s.plugins.find(x => x.installId === installId);
	if (initialPlugin == null) throw new Error('Plugin not found');

	const previousPlugin = deepClone(initialPlugin);
	const previousToken = Object.hasOwn(store.s.pluginTokens, installId) ? store.s.pluginTokens[installId] : null;
	const previousTokenPermissions = Object.hasOwn(store.s.pluginTokenPermissions, installId) ? store.s.pluginTokenPermissions[installId] : null;
	const previousTokenApprovedVersion = Object.hasOwn(store.s.pluginTokenApprovedVersions, installId) ? store.s.pluginTokenApprovedVersions[installId] : null;
	const permissionsChanged = !samePluginPermissions(initialPlugin.permissions, realMeta.permissions);
	const newPermissions = realMeta.permissions ?? [];
	let revocationPending = false;

	// 有効なプラグインの権限が変わる場合は、旧版を止める前に新しい権限を承認してもらう。
	// 承認画面を閉じた場合は何も変更せず、旧版の実行を継続する。
	if (initialPlugin.active && permissionsChanged && newPermissions.length > 0) {
		const candidate: Plugin = {
			...initialPlugin,
			...realMeta,
			config: realMeta.config ?? {},
			configData: Object.fromEntries(Object.entries(initialPlugin.configData).filter(([key]) => realMeta.config?.[key] != null)),
			src: extension.source,
			serverExtension: {
				id: extension.id,
				version: extension.version,
				updatedAt: extension.updatedAt,
			},
		};
		await authorizePlugin(candidate, true);
	}

	const latestBeforeApply = prefer.s.plugins.find(x => x.installId === installId);
	if (latestBeforeApply == null) {
		// 承認待ちの間にアンインストールされた
		await cleanupPluginTokenAfterRemoval(installId);
		throw new Error('Plugin not found');
	}

	prefer.commit('plugins', prefer.s.plugins.map(x => x.installId === installId ? {
		...x,
		...realMeta,
		config: realMeta.config ?? {},
		configData: Object.fromEntries(Object.entries(x.configData).filter(([key]) => realMeta.config?.[key] != null)),
		src: extension.source,
		serverExtension: {
			id: extension.id,
			version: extension.version,
			updatedAt: extension.updatedAt,
		},
	} : x));
	abortPlugin(latestBeforeApply);

	const appliedPlugin = prefer.s.plugins.find(x => x.installId === installId);
	if (appliedPlugin == null) throw new Error('Updated plugin not found');

	if (!permissionsChanged && appliedPlugin.serverExtension != null && Object.hasOwn(store.s.pluginTokens, installId)) {
		// 更新を実行したアカウントは新しい版に同意済み
		setPluginTokenApprovedVersion(installId, appliedPlugin.serverExtension.updatedAt);
	}

	try {
		if (permissionsChanged && newPermissions.length === 0) {
			deletePluginToken(installId);
		}

		if (appliedPlugin.active) {
			await launchPlugin(installId);
		}
	} catch (error) {
		const failedToken = Object.hasOwn(store.s.pluginTokens, installId) ? store.s.pluginTokens[installId] : null;
		const failedPlugin = prefer.s.plugins.find(x => x.installId === installId);
		if (failedPlugin != null) abortPlugin(failedPlugin);

		const current = prefer.s.plugins.find(x => x.installId === installId);
		if (current == null) {
			// 起動待ちの間にアンインストールされた。旧版は復元しない
			await cleanupPluginTokenAfterRemoval(installId);
			throw error;
		}

		prefer.commit('plugins', prefer.s.plugins.map(x => x.installId === installId ? {
			...previousPlugin,
			active: current.active,
			config: previousPlugin.config ?? {},
		} : x));
		restorePluginToken(installId, previousToken, previousTokenPermissions, previousTokenApprovedVersion);

		if (failedToken != null && failedToken !== previousToken) {
			if (!(await revokeTokenOrQueue(failedToken))) revocationPending = true;
		}

		if (current.active) {
			try {
				await launchPlugin(installId);
			} catch (rollbackError) {
				console.error('Failed to restore the previous server extension plugin:', rollbackError);
			}
		}

		throw error;
	}

	if (permissionsChanged) {
		if (newPermissions.length === 0) {
			deletePluginToken(installId);
		}
		if (previousToken != null && previousToken !== store.s.pluginTokens[installId]) {
			if (!(await revokeTokenOrQueue(previousToken))) revocationPending = true;
		}
	}

	return { revocationPending };
}

export async function uninstallPlugin(plugin: Plugin) {
	abortPlugin(plugin);
	prefer.commit('plugins', prefer.s.plugins.filter(x => x.installId !== plugin.installId));

	Object.keys(window.localStorage).forEach(key => {
		if (key.startsWith('aiscript:plugins:' + plugin.installId)) {
			window.localStorage.removeItem(key);
		}
	});

	if (Object.hasOwn(store.s.pluginTokens, plugin.installId)) {
		const token = store.s.pluginTokens[plugin.installId];
		try {
			await os.apiWithDialog('i/revoke-token', {
				token,
			});
		} catch (error) {
			console.error('Failed to revoke the plugin token:', error);
			addPendingTokenRevocation(token);
		}
		deletePluginToken(plugin.installId);
	}
}

const pluginContexts = new Map<Plugin['installId'], Interpreter>();

export const pluginLogs = ref(new Map<Plugin['installId'], {
	at: number;
	message: string;
	isSystem?: boolean;
	isError?: boolean;
}[]>());

type HandlerDef = {
	post_form_action: {
		title: string,
		handler: <T>(form: T, update: (key: unknown, value: unknown) => void) => void;
	};
	user_action: {
		title: string,
		handler: (user: Misskey.entities.UserDetailed) => void;
	};
	note_action: {
		title: string,
		handler: (note: Misskey.entities.Note) => void;
	};
	note_view_interruptor: {
		handler: (note: Misskey.entities.Note) => Misskey.entities.Note | null;
	};
	note_post_interruptor: {
		handler: (note: FIXME) => unknown;
	};
	page_view_interruptor: {
		handler: (page: Misskey.entities.Page) => Misskey.entities.Page;
	};
};

type PluginHandler<K extends keyof HandlerDef> = {
	pluginInstallId: string;
	type: K;
	ctx: HandlerDef[K];
};

let pluginHandlers: PluginHandler<keyof HandlerDef>[] = [];

function addPluginHandler<K extends keyof HandlerDef>(installId: Plugin['installId'], type: K, ctx: PluginHandler<K>['ctx']) {
	pluginLogs.value.get(installId)?.push({
		at: Date.now(),
		isSystem: true,
		message: `Handler registered: ${type}`,
	});
	pluginHandlers.push({ pluginInstallId: installId, type, ctx });
}

export function launchPlugins() {
	return Promise.all(prefer.s.plugins.map(plugin => {
		if (plugin.active) {
			return launchPlugin(plugin.installId);
		} else {
			return Promise.resolve();
		}
	}));
}

async function launchPlugin(id: Plugin['installId']): Promise<void> {
	if (isSafeMode) return;
	let plugin = prefer.s.plugins.find(x => x.installId === id);
	if (!plugin) return;

	// 後方互換性のため
	if (plugin.src == null) return;

	pluginLogs.value.set(plugin.installId, []);

	function systemLog(message: string, isError = false): void {
		pluginLogs.value.get(plugin!.installId)?.push({
			at: Date.now(),
			isSystem: true,
			message,
			isError,
		});
	}

	systemLog('Starting plugin...');

	if (plugin.serverExtension != null && !hasValidServerExtensionPluginToken(plugin) && !canOpenPluginAuthorizationDialog()) {
		systemLog('Plugin authorization is required. Reload it from the plugin settings.', true);
		return;
	}

	try {
		await authorizePlugin(plugin);
	} catch (error) {
		if (error instanceof PluginAuthorizationCanceledError) {
			systemLog('Plugin authorization was canceled', true);
			return;
		}
		throw error;
	}

	const latestPlugin = prefer.s.plugins.find(x => x.installId === id);
	if (latestPlugin == null) {
		await cleanupPluginTokenAfterRemoval(id);
		return;
	}
	if (!latestPlugin.active) return;
	plugin = latestPlugin;
	if (plugin.src == null) return;

	const { Interpreter, utils } = await import('@syuilo/aiscript');
	const { aiScriptReadline } = await import('@/aiscript/api.js');

	const aiscript = new Interpreter(await createPluginEnv({
		plugin: plugin,
		storageKey: 'plugins:' + plugin.installId,
	}), {
		in: aiScriptReadline,
		out: (value): void => {
			pluginLogs.value.get(plugin.installId)?.push({
				at: Date.now(),
				message: utils.reprValue(value),
			});
		},
		log: (): void => {
		},
		err: (err): void => {
			pluginLogs.value.get(plugin.installId)?.push({
				at: Date.now(),
				message: `${err}`,
				isError: true,
			});
			throw err; // install時のtry-catchに反応させる
		},
	});

	pluginContexts.set(plugin.installId, aiscript);

	const parser = await getParser();
	await aiscript.exec(parser.parse(plugin.src)).then(
		() => {
			console.info(
				`%cPlugin installed: ${plugin.name} v${plugin.version}%c`,
				'background: linear-gradient(180deg, #28a745 0%,rgb(23, 90, 37) 100%); color: white; padding: 6px; border-radius: 4px;',
				'',
			);
			systemLog('Plugin started');
		},
		(err) => {
			console.error(
				`%cPlugin install failed: ${plugin.name} v${plugin.version}%c`,
				'background: linear-gradient(180deg, #FF6347 0%, #DC143C 100%); color: white; padding: 6px; border-radius: 4px;',
				'',
				err,
			);
			systemLog(`${err}`, true);
			throw err;
		},
	);
}

export function abortPlugin(plugin: Plugin): void {
	const pluginContext = pluginContexts.get(plugin.installId);
	if (!pluginContext) return;

	pluginContext.abort();
	pluginContexts.delete(plugin.installId);
	pluginLogs.value.delete(plugin.installId);
	pluginHandlers = pluginHandlers.filter(x => x.pluginInstallId !== plugin.installId);
}

export function reloadPlugin(plugin: Plugin): void {
	abortPlugin(plugin);
	launchPlugin(plugin.installId);
}

export async function configPlugin(plugin: Plugin) {
	if (plugin.config == null) {
		throw new Error('This plugin does not have a config');
	}

	const config = plugin.config;
	for (const key in plugin.configData) {
		if (config[key] == null) continue;
		config[key].default = plugin.configData[key];
	}

	const { canceled, result } = await os.form(plugin.name, config);
	if (canceled) return;

	prefer.commit('plugins', prefer.s.plugins.map(x => x.installId === plugin.installId ? { ...x, configData: result } : x));

	reloadPlugin(plugin);
}

export function changePluginActive(plugin: Plugin, active: boolean) {
	prefer.commit('plugins', prefer.s.plugins.map(x => x.installId === plugin.installId ? { ...x, active } : x));

	if (active) {
		launchPlugin(plugin.installId);
	} else {
		abortPlugin(plugin);
	}
}

async function createPluginEnv(opts: { plugin: Plugin; storageKey: string }): Promise<Record<string, values.Value>> {
	const id = opts.plugin.installId;

	const ais = await import('@syuilo/aiscript');
	const values = ais.values;
	const utils: typeof utils_TypeReferenceOnly = ais.utils;
	const { createAiScriptEnv } = await import('@/aiscript/api.js');

	const config = new Map<string, values.Value>();
	for (const [k, v] of Object.entries(opts.plugin.config ?? {})) {
		config.set(k, utils.jsToVal(typeof opts.plugin.configData[k] !== 'undefined' ? opts.plugin.configData[k] : v.default));
	}

	function withContext<T>(fn: (ctx: Interpreter) => T): T {
		const ctx = pluginContexts.get(id);
		if (!ctx) throw new Error('Plugin context not found');
		return fn(ctx);
	}

	const env: Record<string, values.Value> = {
		...createAiScriptEnv({ ...opts, token: getPluginExecutionToken(opts.plugin) }),

		'Plugin:register:post_form_action': values.FN_NATIVE(([title, handler]) => {
			utils.assertString(title);
			utils.assertFunction(handler);
			addPluginHandler(id, 'post_form_action', {
				title: title.value,
				handler: (form, update) => withContext(ctx => {
					ctx.execFn(handler, [utils.jsToVal(form), values.FN_NATIVE(([key, value]) => {
						if (!key || !value) {
							return;
						}
						update(utils.valToJs(key), utils.valToJs(value));
					})]);
				}),
			});
		}),

		'Plugin:register:user_action': values.FN_NATIVE(([title, handler]) => {
			utils.assertString(title);
			utils.assertFunction(handler);
			addPluginHandler(id, 'user_action', {
				title: title.value,
				handler: (user) => withContext(ctx => {
					ctx.execFn(handler, [utils.jsToVal(user)]);
				}),
			});
		}),

		'Plugin:register:note_action': values.FN_NATIVE(([title, handler]) => {
			utils.assertString(title);
			utils.assertFunction(handler);
			addPluginHandler(id, 'note_action', {
				title: title.value,
				handler: (note) => withContext(ctx => {
					ctx.execFn(handler, [utils.jsToVal(note)]);
				}),
			});
		}),

		'Plugin:register:note_view_interruptor': values.FN_NATIVE(([handler]) => {
			utils.assertFunction(handler);
			addPluginHandler(id, 'note_view_interruptor', {
				handler: (note) => withContext(ctx => {
					return utils.valToJs(ctx.execFnSync(handler, [utils.jsToVal(note)])) as Misskey.entities.Note | null;
				}),
			});
		}),

		'Plugin:register:note_post_interruptor': values.FN_NATIVE(([handler]) => {
			utils.assertFunction(handler);
			addPluginHandler(id, 'note_post_interruptor', {
				handler: (note) => withContext(ctx => {
					return utils.valToJs(ctx.execFnSync(handler, [utils.jsToVal(note)]));
				}),
			});
		}),

		'Plugin:register:page_view_interruptor': values.FN_NATIVE(([handler]) => {
			utils.assertFunction(handler);
			addPluginHandler(id, 'page_view_interruptor', {
				handler: (page) => withContext(ctx => {
					return utils.valToJs(ctx.execFnSync(handler, [utils.jsToVal(page)])) as Misskey.entities.Page;
				}),
			});
		}),

		'Plugin:open_url': values.FN_NATIVE(([url]) => {
			utils.assertString(url);
			window.open(url.value, '_blank', 'noopener');
		}),

		'Plugin:config': values.OBJ(config),
	};

	// 後方互換性のため
	env['Plugin:register_post_form_action'] = env['Plugin:register:post_form_action'];
	env['Plugin:register_user_action'] = env['Plugin:register:user_action'];
	env['Plugin:register_note_action'] = env['Plugin:register:note_action'];
	env['Plugin:register_note_view_interruptor'] = env['Plugin:register:note_view_interruptor'];
	env['Plugin:register_note_post_interruptor'] = env['Plugin:register:note_post_interruptor'];
	env['Plugin:register_page_view_interruptor'] = env['Plugin:register:page_view_interruptor'];

	return env;
}

export function getPluginHandlers<K extends keyof HandlerDef>(type: K): HandlerDef[K][] {
	return pluginHandlers.filter((x): x is PluginHandler<K> => x.type === type).map(x => x.ctx);
}
