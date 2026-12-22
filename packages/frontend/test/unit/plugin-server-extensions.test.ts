/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Plugin } from '@/plugin.js';

const h = vi.hoisted(() => ({
	plugins: [] as Plugin[],
	storeState: {
		pluginTokens: {} as Record<string, string>,
		pluginTokenPermissions: {} as Record<string, string[]>,
		pluginTokenApprovedVersions: {} as Record<string, string>,
	} as Record<string, any>,
	popupMock: vi.fn(),
	misskeyApiMock: vi.fn(),
	alertMock: vi.fn(),
	apiWithDialogMock: vi.fn(),
	interpreterExecMock: vi.fn(),
	interpreterAbortMock: vi.fn(),
	envOpts: [] as { plugin: Plugin; storageKey: string; token?: string }[],
	metadata: null as any,
	nextInstallId: 'install-1',
	onCreateAiScriptEnv: null as (() => void) | null,
}));

vi.mock('@/store.js', () => ({
	store: {
		get s() {
			return h.storeState;
		},
		set: (key: string, value: unknown) => {
			h.storeState[key] = value;
		},
	},
}));

vi.mock('@/preferences.js', () => ({
	prefer: {
		get s() {
			return { plugins: h.plugins };
		},
		commit: (key: string, value: unknown) => {
			if (key === 'plugins') h.plugins = value as Plugin[];
		},
	},
}));

vi.mock('@/os.js', () => ({
	popupAsyncWithDialog: h.popupMock,
	apiWithDialog: h.apiWithDialogMock,
	alert: h.alertMock,
	form: vi.fn(),
}));

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: h.misskeyApiMock,
}));

vi.mock('@/i.js', () => ({
	$i: { id: 'user-1' },
}));

vi.mock('@/i18n.js', () => ({
	i18n: {
		ts: new Proxy({}, {
			get: () => '',
		}),
	},
}));

vi.mock('@/utility/id.js', () => ({
	genId: () => h.nextInstallId,
}));

vi.mock('@/utility/clone.js', () => ({
	deepClone: (value: unknown) => structuredClone(value),
}));

vi.mock('@/components/MkTokenGenerateWindow.vue', () => ({
	default: {},
}));

vi.mock('@/aiscript/api.js', () => ({
	aiScriptReadline: () => {},
	createAiScriptEnv: (opts: { plugin: Plugin; storageKey: string; token?: string }) => {
		h.envOpts.push(opts);
		h.onCreateAiScriptEnv?.();
		return {};
	},
}));

vi.mock('@syuilo/aiscript', () => {
	const values = {
		FN_NATIVE: (fn: unknown) => ({ fn }),
		OBJ: (map: unknown) => ({ map }),
		STR: (value: string) => ({ value }),
		NULL: { type: 'null' },
		jsToVal: (value: unknown) => value,
		valToJs: (value: unknown) => value,
	};
	const utils = {
		getLangVersion: () => '1.0.0',
		reprValue: () => '',
		assertString: () => {},
		assertFunction: () => {},
		assertNull: () => {},
		jsToVal: (value: unknown) => value,
		valToJs: (value: unknown) => value,
	};
	class Parser {
		parse() {
			return {};
		}
	}
	class Interpreter {
		static collectMetadata() {
			return { get: () => h.metadata };
		}
		exec() {
			return h.interpreterExecMock();
		}
		abort() {
			h.interpreterAbortMock();
		}
	}
	return { Parser, Interpreter, utils, values };
});

import {
	authorizePlugin,
	flushPendingTokenRevocations,
	installPlugin,
	launchPlugins,
	PluginAuthorizationCanceledError,
	pluginLogs,
	uninstallPlugin,
	updateServerProvidedPlugin,
} from '@/plugin.js';

function makePlugin(overrides: Partial<Plugin> = {}): Plugin {
	return {
		installId: 'install-1',
		name: 'Old Plugin',
		active: true,
		config: {},
		configData: {},
		src: '/// @ 1.0.0\n',
		version: '1.0.0',
		author: 'admin',
		permissions: ['read:account'],
		serverExtension: {
			id: 'ext-1',
			version: '1.0.0',
			updatedAt: '2026-01-01T00:00:00.000Z',
		},
		...overrides,
	};
}

function makeExtension(overrides: Record<string, unknown> = {}) {
	return {
		id: 'ext-1',
		version: '2.0.0',
		updatedAt: '2026-01-02T00:00:00.000Z',
		source: '/// @ 1.0.0\n',
		...overrides,
	};
}

function setStoredToken(installId: string, token: string, permissions: string[], approvedVersion: string) {
	h.storeState.pluginTokens = { [installId]: token };
	h.storeState.pluginTokenPermissions = { [installId]: permissions };
	h.storeState.pluginTokenApprovedVersions = { [installId]: approvedVersion };
}

function pendingRevocationTokens(): string[] {
	const tokens: string[] = [];
	for (let index = 0; index < window.localStorage.length; index++) {
		const key = window.localStorage.key(index);
		if (key == null || !key.startsWith('pluginTokenRevocation:')) continue;
		const value = JSON.parse(window.localStorage.getItem(key) ?? 'null') as { token?: unknown } | null;
		if (typeof value?.token === 'string') tokens.push(value.token);
	}
	return tokens.sort();
}

beforeEach(() => {
	window.localStorage.clear();
	h.plugins = [];
	h.storeState = {
		pluginTokens: {},
		pluginTokenPermissions: {},
		pluginTokenApprovedVersions: {},
	};
	h.popupMock.mockReset();
	h.misskeyApiMock.mockReset();
	h.alertMock.mockReset();
	h.apiWithDialogMock.mockReset();
	h.interpreterExecMock.mockReset().mockResolvedValue(undefined);
	h.interpreterAbortMock.mockReset();
	h.envOpts = [];
	h.nextInstallId = 'install-1';
	h.onCreateAiScriptEnv = null;
	h.metadata = {
		name: 'Old Plugin',
		version: '2.0.0',
		author: 'admin',
		permissions: ['read:account', 'write:notes'],
	};
});

describe('サーバー提供プラグインの更新', () => {
	test('承認画面を閉じた更新は旧版・旧トークンを維持する', async () => {
		const plugin = makePlugin();
		h.plugins = [plugin];
		setStoredToken(plugin.installId, 'old-token', ['read:account'], '2026-01-01T00:00:00.000Z');
		h.popupMock.mockImplementation((_component: unknown, _props: unknown, events: { closed?: () => void }) => {
			events.closed?.();
			return Promise.resolve({ dispose: () => {} });
		});

		await expect(updateServerProvidedPlugin(plugin, makeExtension())).rejects.toBeInstanceOf(PluginAuthorizationCanceledError);

		expect(h.plugins[0].version).toBe('1.0.0');
		expect(h.plugins[0].src).toBe(plugin.src);
		expect(h.plugins[0].active).toBe(true);
		expect(h.storeState.pluginTokens[plugin.installId]).toBe('old-token');
		expect(h.storeState.pluginTokenApprovedVersions[plugin.installId]).toBe('2026-01-01T00:00:00.000Z');
		expect(h.interpreterExecMock).not.toHaveBeenCalled();
		expect(h.misskeyApiMock).not.toHaveBeenCalled();
	});

	test('承認待ちの間に無効化されたプラグインは更新後も起動しない', async () => {
		const plugin = makePlugin();
		h.plugins = [plugin];
		setStoredToken(plugin.installId, 'old-token', ['read:account'], '2026-01-01T00:00:00.000Z');
		h.popupMock.mockImplementation((_component: unknown, _props: unknown, events: { done?: (result: unknown) => void }) => {
			h.plugins = h.plugins.map(x => ({ ...x, active: false }));
			void events.done?.({ name: 'Old Plugin', permissions: ['read:account', 'write:notes'] });
			return Promise.resolve({ dispose: () => {} });
		});
		h.misskeyApiMock.mockImplementation(async (endpoint: string) => {
			if (endpoint === 'miauth/gen-token') return { token: 'new-token' };
			return undefined;
		});

		const result = await updateServerProvidedPlugin(plugin, makeExtension());

		expect(result.revocationPending).toBe(false);
		expect(h.plugins[0].active).toBe(false);
		expect(h.plugins[0].version).toBe('2.0.0');
		expect(h.interpreterExecMock).not.toHaveBeenCalled();
		expect(h.storeState.pluginTokens[plugin.installId]).toBe('new-token');
		expect(h.misskeyApiMock).toHaveBeenCalledWith('i/revoke-token', { token: 'old-token' });
	});

	test('旧トークンの失効に失敗したら保持して再試行でき、更新結果と区別できる', async () => {
		const plugin = makePlugin();
		h.plugins = [plugin];
		setStoredToken(plugin.installId, 'old-token', ['read:account'], '2026-01-01T00:00:00.000Z');
		h.metadata = {
			name: 'Old Plugin',
			version: '2.0.0',
			author: 'admin',
			permissions: [],
		};
		h.misskeyApiMock.mockImplementation(async (endpoint: string) => {
			if (endpoint === 'i/revoke-token') throw new Error('network');
			return undefined;
		});

		const result = await updateServerProvidedPlugin(plugin, makeExtension());

		expect(result.revocationPending).toBe(true);
		expect(h.plugins[0].permissions).toEqual([]);
		expect(h.storeState.pluginTokens[plugin.installId]).toBeUndefined();
		expect(pendingRevocationTokens()).toEqual(['old-token']);
		expect(h.envOpts.at(-1)?.token).toBeUndefined();
		expect(h.interpreterExecMock).toHaveBeenCalled();

		h.misskeyApiMock.mockReset();
		h.misskeyApiMock.mockResolvedValue(undefined);
		await flushPendingTokenRevocations();

		expect(pendingRevocationTokens()).toEqual([]);
		expect(h.misskeyApiMock).toHaveBeenCalledWith('i/revoke-token', { token: 'old-token' });
	});

	test('権限宣言のないサーバー提供プラグインにはトークンを渡さず、残ったトークンを片付ける', async () => {
		const plugin = makePlugin({ permissions: [] });
		h.plugins = [plugin];
		setStoredToken(plugin.installId, 'old-token', ['read:account'], '2026-01-01T00:00:00.000Z');
		h.misskeyApiMock.mockResolvedValue(undefined);

		await authorizePlugin(plugin);

		expect(h.storeState.pluginTokens[plugin.installId]).toBeUndefined();
		expect(h.misskeyApiMock).toHaveBeenCalledWith('i/revoke-token', { token: 'old-token' });
	});

	test('再試行キューを保存できない場合も旧トークンの失効を試みる', async () => {
		const plugin = makePlugin({ permissions: [] });
		h.plugins = [plugin];
		setStoredToken(plugin.installId, 'old-token', ['read:account'], '2026-01-01T00:00:00.000Z');
		h.misskeyApiMock.mockResolvedValue(undefined);
		const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('QuotaExceededError');
		});

		try {
			await authorizePlugin(plugin);
		} finally {
			setItemSpy.mockRestore();
			consoleErrorSpy.mockRestore();
		}

		await vi.waitFor(() => {
			expect(h.misskeyApiMock).toHaveBeenCalledWith('i/revoke-token', { token: 'old-token' });
		});
		expect(pendingRevocationTokens()).toEqual([]);
	});

	test('別アカウントで更新された版は権限が同じでも再承認を求め、旧トークンを失効させる', async () => {
		const plugin = makePlugin({
			serverExtension: {
				id: 'ext-1',
				version: '2.0.0',
				updatedAt: '2026-01-02T00:00:00.000Z',
			},
		});
		h.plugins = [plugin];
		setStoredToken(plugin.installId, 'old-token', ['read:account'], '2026-01-01T00:00:00.000Z');
		h.popupMock.mockImplementation((_component: unknown, _props: unknown, events: { done?: (result: unknown) => void }) => {
			void events.done?.({ name: 'Old Plugin', permissions: ['read:account'] });
			return Promise.resolve({ dispose: () => {} });
		});
		h.misskeyApiMock.mockImplementation(async (endpoint: string) => {
			if (endpoint === 'miauth/gen-token') return { token: 'new-token' };
			return undefined;
		});

		await authorizePlugin(plugin);

		expect(h.popupMock).toHaveBeenCalledOnce();
		expect(h.storeState.pluginTokens[plugin.installId]).toBe('new-token');
		expect(h.storeState.pluginTokenApprovedVersions[plugin.installId]).toBe('2026-01-02T00:00:00.000Z');
		expect(h.misskeyApiMock).toHaveBeenCalledWith('i/revoke-token', { token: 'old-token' });
	});

	test('承認ダイアログで選択した実効権限を承認記録として保存し、宣言内なら再承認しない', async () => {
		const plugin = makePlugin();
		h.plugins = [plugin];
		h.popupMock.mockImplementation((_component: unknown, _props: unknown, events: { done?: (result: unknown) => void }) => {
			void events.done?.({ name: 'Old Plugin', permissions: ['read:account'] });
			return Promise.resolve({ dispose: () => {} });
		});
		h.misskeyApiMock.mockImplementation(async (endpoint: string) => {
			if (endpoint === 'miauth/gen-token') return { token: 'new-token' };
			return undefined;
		});

		await authorizePlugin(plugin);
		expect(h.storeState.pluginTokenPermissions[plugin.installId]).toEqual(['read:account']);

		await authorizePlugin(plugin);
		expect(h.popupMock).toHaveBeenCalledOnce();
	});

	test('権限が変わる更新は再承認後に新トークンへ切り替え、旧トークンを失効させる', async () => {
		const plugin = makePlugin();
		h.plugins = [plugin];
		setStoredToken(plugin.installId, 'old-token', ['read:account'], '2026-01-01T00:00:00.000Z');
		h.popupMock.mockImplementation((_component: unknown, _props: unknown, events: { done?: (result: unknown) => void }) => {
			void events.done?.({ name: 'Old Plugin', permissions: ['read:account', 'write:notes'] });
			return Promise.resolve({ dispose: () => {} });
		});
		h.misskeyApiMock.mockImplementation(async (endpoint: string) => {
			if (endpoint === 'miauth/gen-token') return { token: 'new-token' };
			return undefined;
		});

		const result = await updateServerProvidedPlugin(plugin, makeExtension());

		expect(result.revocationPending).toBe(false);
		expect(h.plugins[0].version).toBe('2.0.0');
		expect(h.plugins[0].permissions).toEqual(['read:account', 'write:notes']);
		expect(h.storeState.pluginTokens[plugin.installId]).toBe('new-token');
		expect(h.storeState.pluginTokenApprovedVersions[plugin.installId]).toBe('2026-01-02T00:00:00.000Z');
		expect(h.misskeyApiMock).toHaveBeenCalledWith('i/revoke-token', { token: 'old-token' });
		expect(h.interpreterExecMock).toHaveBeenCalledOnce();
		expect(h.envOpts.at(-1)?.token).toBe('new-token');
	});

	test('新トークン保存後の起動待ち中も旧トークンの失効要求を永続化する', async () => {
		const plugin = makePlugin();
		h.plugins = [plugin];
		setStoredToken(plugin.installId, 'old-token', ['read:account'], '2026-01-01T00:00:00.000Z');
		h.popupMock.mockImplementation((_component: unknown, _props: unknown, events: { done?: (result: unknown) => void }) => {
			void events.done?.({ name: 'Old Plugin', permissions: ['read:account', 'write:notes'] });
			return Promise.resolve({ dispose: () => {} });
		});
		h.misskeyApiMock.mockImplementation(async (endpoint: string) => {
			if (endpoint === 'miauth/gen-token') return { token: 'new-token' };
			return undefined;
		});
		let releaseExec: (() => void) | null = null;
		h.interpreterExecMock.mockImplementation(() => new Promise<void>(resolve => {
			releaseExec = resolve;
		}));

		const updatePromise = updateServerProvidedPlugin(plugin, makeExtension());
		await vi.waitFor(() => {
			expect(releaseExec).not.toBeNull();
		});

		expect(h.storeState.pluginTokens[plugin.installId]).toBe('new-token');
		expect(pendingRevocationTokens()).toEqual(['old-token']);
		expect(h.misskeyApiMock).not.toHaveBeenCalledWith('i/revoke-token', { token: 'old-token' });

		releaseExec!();
		const result = await updatePromise;
		expect(result.revocationPending).toBe(false);
		expect(pendingRevocationTokens()).toEqual([]);
	});

	test('権限削除の更新でも起動待ち中は旧トークンの失効要求を永続化する', async () => {
		const plugin = makePlugin();
		h.plugins = [plugin];
		setStoredToken(plugin.installId, 'old-token', ['read:account'], '2026-01-01T00:00:00.000Z');
		h.metadata = {
			name: 'Old Plugin',
			version: '2.0.0',
			author: 'admin',
			permissions: [],
		};
		h.misskeyApiMock.mockResolvedValue(undefined);
		let releaseExec: (() => void) | null = null;
		h.interpreterExecMock.mockImplementation(() => new Promise<void>(resolve => {
			releaseExec = resolve;
		}));

		const updatePromise = updateServerProvidedPlugin(plugin, makeExtension());
		await vi.waitFor(() => {
			expect(releaseExec).not.toBeNull();
		});

		expect(h.storeState.pluginTokens[plugin.installId]).toBeUndefined();
		expect(pendingRevocationTokens()).toEqual(['old-token']);

		releaseExec!();
		await updatePromise;
		expect(pendingRevocationTokens()).toEqual([]);
	});

	test('新バージョンの起動に失敗したら旧版・旧トークンへ戻す', async () => {
		const plugin = makePlugin();
		h.plugins = [plugin];
		setStoredToken(plugin.installId, 'old-token', ['read:account'], '2026-01-01T00:00:00.000Z');
		h.metadata = {
			name: 'Old Plugin',
			version: '2.0.0',
			author: 'admin',
			permissions: ['read:account'],
		};
		h.interpreterExecMock
			.mockRejectedValueOnce(new Error('boom'))
			.mockResolvedValue(undefined);

		await expect(updateServerProvidedPlugin(plugin, makeExtension())).rejects.toThrow('boom');

		expect(h.plugins[0].version).toBe('1.0.0');
		expect(h.plugins[0].src).toBe(plugin.src);
		expect(h.plugins[0].active).toBe(true);
		expect(h.storeState.pluginTokens[plugin.installId]).toBe('old-token');
		expect(h.storeState.pluginTokenApprovedVersions[plugin.installId]).toBe('2026-01-01T00:00:00.000Z');
		expect(h.interpreterExecMock).toHaveBeenCalledTimes(2);
	});

	test('権限変更の更新が起動に失敗したら旧トークンを再試行キューから外して復元する', async () => {
		const plugin = makePlugin();
		h.plugins = [plugin];
		setStoredToken(plugin.installId, 'old-token', ['read:account'], '2026-01-01T00:00:00.000Z');
		h.metadata = {
			name: 'Old Plugin',
			version: '2.0.0',
			author: 'admin',
			permissions: ['read:account', 'write:notes'],
		};
		h.popupMock.mockImplementation((_component: unknown, _props: unknown, events: { done?: (result: unknown) => void }) => {
			void events.done?.({ name: 'Old Plugin', permissions: ['read:account', 'write:notes'] });
			return Promise.resolve({ dispose: () => {} });
		});
		h.misskeyApiMock.mockImplementation(async (endpoint: string) => {
			if (endpoint === 'miauth/gen-token') return { token: 'new-token' };
			return undefined;
		});
		h.interpreterExecMock
			.mockRejectedValueOnce(new Error('boom'))
			.mockResolvedValue(undefined);

		await expect(updateServerProvidedPlugin(plugin, makeExtension())).rejects.toThrow('boom');

		expect(h.plugins[0].version).toBe('1.0.0');
		expect(h.storeState.pluginTokens[plugin.installId]).toBe('old-token');
		expect(pendingRevocationTokens()).toEqual([]);
		expect(h.misskeyApiMock).toHaveBeenCalledWith('i/revoke-token', { token: 'new-token' });
		expect(h.misskeyApiMock).not.toHaveBeenCalledWith('i/revoke-token', { token: 'old-token' });
	});

	test('アンインストール時の失効失敗も再試行キューへ保持する', async () => {
		const plugin = makePlugin();
		h.plugins = [plugin];
		setStoredToken(plugin.installId, 'old-token', ['read:account'], '2026-01-01T00:00:00.000Z');
		h.apiWithDialogMock.mockRejectedValue(new Error('network'));

		await uninstallPlugin(plugin);

		expect(h.plugins).toEqual([]);
		expect(h.storeState.pluginTokens[plugin.installId]).toBeUndefined();
		expect(pendingRevocationTokens()).toEqual(['old-token']);
	});

	test('トークンがない更新でも適用前に承認を求め、取り消したら旧版を維持する', async () => {
		const plugin = makePlugin();
		h.plugins = [plugin];
		h.metadata = {
			name: 'Old Plugin',
			version: '2.0.0',
			author: 'admin',
			permissions: ['read:account'],
		};
		h.popupMock.mockImplementation((_component: unknown, _props: unknown, events: { closed?: () => void }) => {
			events.closed?.();
			return Promise.resolve({ dispose: () => {} });
		});

		await expect(updateServerProvidedPlugin(plugin, makeExtension())).rejects.toBeInstanceOf(PluginAuthorizationCanceledError);

		expect(h.plugins[0].version).toBe('1.0.0');
		expect(h.plugins[0].src).toBe(plugin.src);
		expect(h.plugins[0].active).toBe(true);
		expect(h.storeState.pluginTokens[plugin.installId]).toBeUndefined();
		expect(h.interpreterExecMock).not.toHaveBeenCalled();
	});

	test('保存済み承認が宣言を超える更新の再認可で失効が失敗したら結果に反映する', async () => {
		const plugin = makePlugin();
		h.plugins = [plugin];
		setStoredToken(plugin.installId, 'old-token', ['read:account', 'write:notes'], '2026-01-01T00:00:00.000Z');
		h.metadata = {
			name: 'Old Plugin',
			version: '2.0.0',
			author: 'admin',
			permissions: ['read:account'],
		};
		h.popupMock.mockImplementation((_component: unknown, _props: unknown, events: { done?: (result: unknown) => void }) => {
			void events.done?.({ name: 'Old Plugin', permissions: ['read:account'] });
			return Promise.resolve({ dispose: () => {} });
		});
		h.misskeyApiMock.mockImplementation(async (endpoint: string) => {
			if (endpoint === 'miauth/gen-token') return { token: 'new-token' };
			if (endpoint === 'i/revoke-token') throw new Error('network');
			return undefined;
		});

		const result = await updateServerProvidedPlugin(plugin, makeExtension());

		expect(result.revocationPending).toBe(true);
		expect(pendingRevocationTokens()).toEqual(['old-token']);
		expect(h.storeState.pluginTokens[plugin.installId]).toBe('new-token');
	});
});

describe('サーバー提供プラグインのインストール', () => {
	test('承認をキャンセルしたらインストールを巻き戻す', async () => {
		h.metadata = {
			name: 'New Plugin',
			version: '1.0.0',
			author: 'admin',
			permissions: ['read:account'],
		};
		h.popupMock.mockImplementation((_component: unknown, _props: unknown, events: { closed?: () => void }) => {
			events.closed?.();
			return Promise.resolve({ dispose: () => {} });
		});

		await expect(installPlugin('/// @ 1.0.0')).rejects.toBeInstanceOf(PluginAuthorizationCanceledError);

		expect(h.plugins).toEqual([]);
		expect(h.storeState.pluginTokens).toEqual({});
		expect(h.misskeyApiMock).not.toHaveBeenCalled();
	});
});

describe('プラグイン起動', () => {
	test('起動待ちの間にアンインストールされたプラグインは実行せずトークンも片付ける', async () => {
		const plugin = makePlugin();
		h.plugins = [plugin];
		setStoredToken(plugin.installId, 'old-token', ['read:account'], '2026-01-01T00:00:00.000Z');
		// アンインストールの失効待ちで止めておき、起動側の後始末でトークンが片付くことを確認する
		h.apiWithDialogMock.mockReturnValue(new Promise(() => {}));
		h.misskeyApiMock.mockResolvedValue(undefined);
		h.onCreateAiScriptEnv = () => {
			h.onCreateAiScriptEnv = null;
			void uninstallPlugin(plugin);
		};

		await launchPlugins();

		expect(h.interpreterExecMock).not.toHaveBeenCalled();
		expect(h.storeState.pluginTokens[plugin.installId]).toBeUndefined();
		expect(pluginLogs.value.has(plugin.installId)).toBe(false);
		await vi.waitFor(() => {
			expect(h.misskeyApiMock).toHaveBeenCalledWith('i/revoke-token', { token: 'old-token' });
			expect(pendingRevocationTokens()).toEqual([]);
		});
	});
});
