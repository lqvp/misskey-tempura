/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { providedClientExtensionsRevision } from '@/misc/provided-client-extensions.js';
import type { ProvidedClientExtension } from '@/models/Meta.js';

function extension(overrides: Partial<ProvidedClientExtension> = {}): ProvidedClientExtension {
	return {
		id: 'extension-1',
		type: 'css',
		name: 'Extension',
		description: null,
		author: null,
		version: '1.0.0',
		source: 'body {}',
		featured: false,
		published: true,
		updatedAt: '2026-01-01T00:00:00.000Z',
		...overrides,
	};
}

describe('providedClientExtensionsRevision', () => {
	test('changes when source changes even if updatedAt is unchanged', () => {
		const before = providedClientExtensionsRevision([extension()]);
		const after = providedClientExtensionsRevision([extension({ source: 'body { color: red; }' })]);

		expect(after).not.toBe(before);
	});

	test('changes when published changes even if updatedAt is unchanged', () => {
		const before = providedClientExtensionsRevision([extension()]);
		const after = providedClientExtensionsRevision([extension({ published: false })]);

		expect(after).not.toBe(before);
	});

	test('is stable for the same catalog', () => {
		const extensions = [extension(), extension({ id: 'extension-2', updatedAt: '2026-01-02T00:00:00.000Z' })];

		expect(providedClientExtensionsRevision(extensions)).toBe(providedClientExtensionsRevision(extensions));
	});
});
