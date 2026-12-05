/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, test, assert } from 'vitest';
import { normalizePostFormActions } from '@tempura/frontend/utility/post-form.js';
import { getPostableDeliveryTargets } from '@tempura/frontend/utility/post-form-delivery.js';

describe('post-form', () => {
	test('normalizes invalid and duplicated actions', () => {
		assert.deepEqual(normalizePostFormActions(['poll', 'invalid', 'mention', 'poll']), ['poll', 'mention']);
	});

	test('keeps meaningful delivery targets for posting', () => {
		const includeEmpty = { mode: 'include' as const, hosts: [] };
		const includeHosts = { mode: 'include' as const, hosts: ['example.com'] };
		const excludeHosts = { mode: 'exclude' as const, hosts: ['example.com'] };

		assert.equal(getPostableDeliveryTargets(includeEmpty), includeEmpty);
		assert.equal(getPostableDeliveryTargets(includeHosts), includeHosts);
		assert.equal(getPostableDeliveryTargets(excludeHosts), excludeHosts);
	});

	test('omits empty exclude delivery targets for posting', () => {
		assert.equal(getPostableDeliveryTargets({ mode: 'exclude', hosts: [] }), undefined);
		assert.equal(getPostableDeliveryTargets(null), undefined);
	});
});
