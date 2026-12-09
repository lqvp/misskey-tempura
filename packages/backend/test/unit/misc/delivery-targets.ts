/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { createDeliveryTargetPolicy, normalizeDeliveryTargetHost, normalizeDeliveryTargetHostFromUrl, normalizeDeliveryTargets } from '@/misc/delivery-targets.js';

describe('normalizeDeliveryTargetHost', () => {
	test('空白を取り除き大文字小文字をそろえる', () => {
		expect(normalizeDeliveryTargetHost('  Example.COM\t')).toBe('example.com');
	});

	test('IDN を punycode にそろえ、末尾のドットを除去する', () => {
		expect(normalizeDeliveryTargetHost('例え.jp')).toBe('xn--r8jz45g.jp');
		expect(normalizeDeliveryTargetHost('XN--R8JZ45G.JP')).toBe('xn--r8jz45g.jp');
		expect(normalizeDeliveryTargetHost('example.com.')).toBe('example.com');
	});

	test('既定の https ポートは落とし、既定以外のポートは残す', () => {
		expect(normalizeDeliveryTargetHost('example.com:443')).toBe('example.com');
		expect(normalizeDeliveryTargetHost('example.com:8443')).toBe('example.com:8443');
	});

	test('ホストとして解釈できない値は無効にする', () => {
		expect(normalizeDeliveryTargetHost('')).toBeNull();
		expect(normalizeDeliveryTargetHost('example .com')).toBeNull();
		expect(normalizeDeliveryTargetHost('example.com/path')).toBeNull();
		expect(normalizeDeliveryTargetHost('https://example.com')).toBeNull();
	});
});

describe('normalizeDeliveryTargetHostFromUrl', () => {
	test('URL のホストを deliveryTargets と同じ形にする', () => {
		expect(normalizeDeliveryTargetHostFromUrl('https://EXAMPLE.com:443/users/alice#main-key')).toBe('example.com');
		expect(normalizeDeliveryTargetHostFromUrl('https://例え.jp/inbox')).toBe('xn--r8jz45g.jp');
	});

	test('URL ではスキームに応じて既定ポートを落とし、既定以外のポートは残す', () => {
		expect(normalizeDeliveryTargetHostFromUrl('http://example.com:80/inbox')).toBe('example.com');
		expect(normalizeDeliveryTargetHostFromUrl('https://example.com:8443/inbox')).toBe('example.com:8443');
	});
});

describe('normalizeDeliveryTargets', () => {
	test('既存データの未正規化ホストを正規化し、重複と無効値を除く', () => {
		expect(normalizeDeliveryTargets({
			mode: 'include',
			hosts: [
				' Example.COM ',
				'example.com:443',
				'例え.jp',
				'xn--r8jz45g.jp',
				'example.com:8443',
				'example .com',
			],
		})).toEqual({
			mode: 'include',
			hosts: ['example.com', 'xn--r8jz45g.jp', 'example.com:8443'],
		});
	});
});

describe('createDeliveryTargetPolicy', () => {
	test('include は正規化後に一致するホストだけ許可する', () => {
		const policy = createDeliveryTargetPolicy({ mode: 'include', hosts: [' Example.COM '] });
		expect(policy?.allowsHost('example.com:443')).toBe(true);
		expect(policy?.allowsHost('other.example.com')).toBe(false);
		expect(policy?.allowsHost(null)).toBe(false);
	});

	test('exclude は正規化後に一致するホストだけ拒否する', () => {
		const policy = createDeliveryTargetPolicy({ mode: 'exclude', hosts: ['例え.jp'] });
		expect(policy?.allowsHost('xn--r8jz45g.jp')).toBe(false);
		expect(policy?.allowsHost('other.example.com')).toBe(true);
		expect(policy?.allowsHost(null)).toBe(true);
	});

	test('既定以外のポートがあるホストはポートなしと区別する', () => {
		const policy = createDeliveryTargetPolicy({ mode: 'include', hosts: ['example.com'] });
		expect(policy?.allowsHost('example.com')).toBe(true);
		expect(policy?.allowsHost('example.com:8443')).toBe(false);
	});
});
