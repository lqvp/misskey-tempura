/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { getPublicVersion } from './build-pre.mjs';

test('tempura development versions expose the previous stable release', () => {
	assert.equal(getPublicVersion('2026.11.1-tempura-2.0.29-dev'), '2026.11.1-tempura-2.0.28');
	assert.equal(getPublicVersion('2026.11.1-tempura-2.0.2-dev'), '2026.11.1-tempura-2.0.1');
});

test('stable and non-tempura versions are unchanged', () => {
	assert.equal(getPublicVersion('2026.11.1-tempura-2.0.28'), '2026.11.1-tempura-2.0.28');
	assert.equal(getPublicVersion('2026.11.1'), '2026.11.1');
	assert.equal(getPublicVersion('2026.11.1-tempura-2.0.29-rc.1'), '2026.11.1-tempura-2.0.29-rc.1');
});

test('development versions without a previous patch release are unchanged', () => {
	assert.equal(getPublicVersion('2026.11.1-tempura-2.0.0-dev'), '2026.11.1-tempura-2.0.0-dev');
});
