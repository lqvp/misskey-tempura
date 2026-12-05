/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { getPublicVersion } from './build-pre.mjs';

const latestStable = '2026.11.1-tempura-2.0.28';

test('tempura development versions expose the latest stable release', () => {
	assert.equal(getPublicVersion('2026.11.1-tempura-2.0.29-dev', latestStable), latestStable);
	assert.equal(getPublicVersion('2027.1.1-tempura-3.0.0-dev', latestStable), latestStable);
});

test('development versions keep downstream suffixes after stable normalization', () => {
	assert.equal(getPublicVersion('2026.11.1-tempura-2.0.29-dev-ririca.0', latestStable), `${latestStable}-ririca.0`);
});

test('stable and non-development versions are unchanged', () => {
	assert.equal(getPublicVersion('2026.11.1-tempura-2.0.28', latestStable), '2026.11.1-tempura-2.0.28');
	assert.equal(getPublicVersion('2026.11.1', latestStable), '2026.11.1');
	assert.equal(getPublicVersion('2026.11.1-tempura-2.0.29-rc.1', latestStable), '2026.11.1-tempura-2.0.29-rc.1');
});

test('development versions are unchanged without a valid stable release', () => {
	assert.equal(getPublicVersion('2026.11.1-tempura-2.0.29-dev'), '2026.11.1-tempura-2.0.29-dev');
	assert.equal(getPublicVersion('2026.11.1-tempura-2.0.29-dev', '2026.11.1-tempura-2.0.28-dev'), '2026.11.1-tempura-2.0.29-dev');
});
