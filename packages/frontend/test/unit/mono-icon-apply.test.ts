/*
 * SPDX-FileCopyrightText: chan-mai
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { buildMonoIconExitRequest, needsMonoIconApply } from '@/utility/mono-icon-apply.js';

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

describe('needsMonoIconApply', () => {
	test('skips onlyIfUnset requests when the avatar is already set', () => {
		expect(needsMonoIconApply({ onlyIfUnset: true }, 'avatar-id')).toBe(false);
		expect(needsMonoIconApply({ color: '#aabbcc', onlyIfUnset: true }, 'avatar-id')).toBe(false);
	});

	test('applies onlyIfUnset requests when the avatar is unset', () => {
		expect(needsMonoIconApply({ onlyIfUnset: true }, null)).toBe(true);
		expect(needsMonoIconApply({ color: '#aabbcc', onlyIfUnset: true }, null)).toBe(true);
	});

	test('applies unconditional requests even when the avatar is set', () => {
		expect(needsMonoIconApply({ color: '#aabbcc', onlyIfUnset: false }, 'avatar-id')).toBe(true);
	});
});
