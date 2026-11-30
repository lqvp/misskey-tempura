/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { isInstanceBlocked, isUserFromBlockedInstance } from '@/misc/is-instance-muted.js';

describe('misc:is-instance-muted', () => {
	describe('isInstanceBlocked', () => {
		test('returns true when the author is on a blocked instance', () => {
			expect(isInstanceBlocked({ user: { host: 'blocked.example' } } as any, new Set(['blocked.example']))).toBe(true);
		});

		test('returns true when the reply author is on a blocked instance', () => {
			expect(isInstanceBlocked({
				user: { host: null },
				reply: { user: { host: 'blocked.example' } },
			} as any, new Set(['blocked.example']))).toBe(true);
		});

		test('returns true when the renote author is on a blocked instance', () => {
			expect(isInstanceBlocked({
				user: { host: null },
				renote: { user: { host: 'blocked.example' } },
			} as any, new Set(['blocked.example']))).toBe(true);
		});

		test('uses denormalized entity host fields when relations are not loaded', () => {
			expect(isInstanceBlocked({ userHost: 'blocked.example' } as any, new Set(['blocked.example']))).toBe(true);
			expect(isInstanceBlocked({ userHost: null, replyUserHost: 'blocked.example' } as any, new Set(['blocked.example']))).toBe(true);
			expect(isInstanceBlocked({ userHost: null, renoteUserHost: 'blocked.example' } as any, new Set(['blocked.example']))).toBe(true);
		});

		test('checks the reply and renote authors of a renoted note', () => {
			expect(isInstanceBlocked({
				userHost: null,
				renote: { userHost: null, replyUserHost: 'blocked.example' },
			} as any, new Set(['blocked.example']))).toBe(true);
			expect(isInstanceBlocked({
				user: { host: null },
				renote: { user: { host: null }, renote: { user: { host: 'blocked.example' } } },
			} as any, new Set(['blocked.example']))).toBe(true);
		});

		test('follows nested renotes beyond the second level', () => {
			expect(isInstanceBlocked({
				user: { host: null },
				renote: {
					user: { host: null },
					renote: {
						user: { host: null },
						renote: { user: { host: 'blocked.example' } },
					},
				},
			} as any, new Set(['blocked.example']))).toBe(true);
		});

		test('stops on cyclic renote data', () => {
			const a: any = { user: { host: null } };
			const b: any = { user: { host: null } };
			a.renote = b;
			b.renote = a;

			expect(isInstanceBlocked(a, new Set(['blocked.example']))).toBe(false);
		});

		test('returns false for unrelated and local notes', () => {
			expect(isInstanceBlocked({ user: { host: null } } as any, new Set(['blocked.example']))).toBe(false);
			expect(isInstanceBlocked({ user: { host: 'other.example' } } as any, new Set(['blocked.example']))).toBe(false);
		});
	});

	describe('isUserFromBlockedInstance', () => {
		test('returns true only when the notifier is on a blocked instance', () => {
			expect(isUserFromBlockedInstance({ user: { host: 'blocked.example' } } as any, new Set(['blocked.example']))).toBe(true);
			expect(isUserFromBlockedInstance({ user: { host: 'other.example' } } as any, new Set(['blocked.example']))).toBe(false);
			expect(isUserFromBlockedInstance({ user: { host: null } } as any, new Set(['blocked.example']))).toBe(false);
		});
	});
});
