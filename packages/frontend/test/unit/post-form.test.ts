/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, test, assert } from 'vitest';
import { normalizePostFormActions } from '@/utility/post-form.js';

describe('post-form', () => {
	test('normalizes invalid and duplicated actions', () => {
		assert.deepEqual(normalizePostFormActions(['poll', 'invalid', 'mention', 'poll']), ['poll', 'mention']);
	});
});
