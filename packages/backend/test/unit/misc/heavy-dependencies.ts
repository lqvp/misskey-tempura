/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test, vi } from 'vitest';

describe('heavy dependency loaders', () => {
	const generateRegistrationOptions = vi.fn();
	const isoCBOR = { encode: vi.fn() };
	const isoUint8Array = { fromUTF8String: vi.fn() };
	const importWebAuthn = vi.fn(() => ({ generateRegistrationOptions }));
	const importHelpers = vi.fn(() => ({ isoCBOR, isoUint8Array }));
	const createTransport = vi.fn();
	const sanitizeHtml = vi.fn();
	const got = vi.fn();
	const importNodemailer = vi.fn(() => ({ createTransport }));
	const importSanitizeHtml = vi.fn(() => ({ default: sanitizeHtml }));
	const importGot = vi.fn(() => ({ default: got }));
	const imports = [importWebAuthn, importHelpers, importNodemailer, importSanitizeHtml, importGot];

	beforeEach(() => {
		vi.resetModules();
		vi.clearAllMocks();
		vi.doMock('@simplewebauthn/server', importWebAuthn);
		vi.doMock('@simplewebauthn/server/helpers', importHelpers);
		vi.doMock('nodemailer', importNodemailer);
		vi.doMock('sanitize-html', importSanitizeHtml);
		vi.doMock('got', importGot);
	});

	test('importing the loader module leaves all libraries unloaded', async () => {
		await import('@/misc/heavy-dependencies.js');
		for (const factory of imports) expect(factory).not.toHaveBeenCalled();
	});

	test.each([
		['loadNodemailer', importNodemailer, { createTransport }],
		['loadSanitizeHtml', importSanitizeHtml, { default: sanitizeHtml }],
		['loadGot', importGot, { default: got }],
	] as const)('%s memoizes its module without loading other libraries', async (name, factory, exports) => {
		const loaders = await import('@/misc/heavy-dependencies.js');
		const load = loaders[name];
		const promise = load();
		expect(load()).toBe(promise);
		await expect(promise).resolves.toMatchObject(exports);
		expect(factory).toHaveBeenCalledOnce();
		for (const other of imports.filter(it => it !== factory)) expect(other).not.toHaveBeenCalled();
	});

	test('memoizes WebAuthn and its helpers without loading other libraries', async () => {
		const { loadWebAuthn } = await import('@/misc/heavy-dependencies.js');
		const promise = loadWebAuthn();
		expect(loadWebAuthn()).toBe(promise);
		await expect(promise).resolves.toMatchObject({ generateRegistrationOptions, isoCBOR, isoUint8Array });
		expect(importWebAuthn).toHaveBeenCalledOnce();
		expect(importHelpers).toHaveBeenCalledOnce();
		for (const other of imports.filter(it => it !== importWebAuthn && it !== importHelpers)) expect(other).not.toHaveBeenCalled();
	});

	test.each([
		['nodemailer', 'loadNodemailer'],
		['sanitize-html', 'loadSanitizeHtml'],
		['got', 'loadGot'],
		['@simplewebauthn/server', 'loadWebAuthn'],
		['@simplewebauthn/server/helpers', 'loadWebAuthn'],
	] as const)('preserves a %s import rejection in the memoized promise', async (pkg, name) => {
		vi.doMock(pkg, () => { throw new Error('dependency unavailable'); });
		const loaders = await import('@/misc/heavy-dependencies.js');
		const load = loaders[name];
		const promise = load();
		expect(load()).toBe(promise);
		await expect(promise).rejects.toThrow();
	});
});
