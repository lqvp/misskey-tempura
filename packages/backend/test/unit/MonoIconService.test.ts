/*
 * SPDX-FileCopyrightText: chan-mai
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import type { UsersRepository } from '@/models/_.js';
import type { DriveService } from '@/core/DriveService.js';
import type { DriveFileEntityService } from '@/core/entities/DriveFileEntityService.js';
import type { UserEntityService } from '@/core/entities/UserEntityService.js';
import type { GlobalEventService } from '@/core/GlobalEventService.js';
import type { AccountUpdateService } from '@/core/AccountUpdateService.js';
import { MonoIconService } from '@/core/MonoIconService.js';

function createService(): MonoIconService {
	return new MonoIconService(
		{} as unknown as UsersRepository,
		{} as unknown as DriveService,
		{} as unknown as DriveFileEntityService,
		{} as unknown as UserEntityService,
		{} as unknown as GlobalEventService,
		{} as unknown as AccountUpdateService,
	);
}

describe('MonoIconService', () => {
	describe('generatePalette', () => {
		test('12色の#rrggbb形式の色を返す', () => {
			const palette = createService().generatePalette();

			expect(palette.colors).toHaveLength(12);
			for (const color of palette.colors) {
				expect(color).toMatch(/^#[0-9a-f]{6}$/);
			}
		});

		test('initialはcolorsに含まれる', () => {
			const service = createService();
			for (let i = 0; i < 50; i++) {
				const palette = service.generatePalette();
				expect(palette.colors).toContain(palette.initial);
			}
		});
	});

	describe('normalizeColor', () => {
		test('#abcを#aabbccに展開する', () => {
			expect(createService().normalizeColor('#abc')).toBe('#aabbcc');
		});

		test('大文字を小文字に揃える', () => {
			const service = createService();
			expect(service.normalizeColor('#ABC')).toBe('#aabbcc');
			expect(service.normalizeColor('#AbCdEf')).toBe('#abcdef');
		});

		test('6桁の小文字はそのまま返す', () => {
			expect(createService().normalizeColor('#123456')).toBe('#123456');
		});
	});
});
