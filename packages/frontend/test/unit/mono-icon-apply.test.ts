/*
 * SPDX-FileCopyrightText: chan-mai
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { buildMonoIconExitRequest } from '@/utility/mono-icon-apply.js';

describe('buildMonoIconExitRequest', () => {
	test('applies the user selected color unconditionally', () => {
		expect(buildMonoIconExitRequest(true, '#AABBCC')).toEqual({ color: '#aabbcc', onlyIfUnset: false });
	});

	test('applies the color shown in the picker without a user selection', () => {
		expect(buildMonoIconExitRequest(false, '#AABBCC')).toEqual({ color: '#aabbcc', onlyIfUnset: true });
	});

	test('omits the color when the draft color is missing', () => {
		expect(buildMonoIconExitRequest(false, null)).toEqual({ onlyIfUnset: true });
		expect(buildMonoIconExitRequest(true, null)).toEqual({ onlyIfUnset: true });
	});

	test('omits the color when the draft color is invalid', () => {
		expect(buildMonoIconExitRequest(false, 'red')).toEqual({ onlyIfUnset: true });
		expect(buildMonoIconExitRequest(true, 'red')).toEqual({ onlyIfUnset: true });
	});
});
