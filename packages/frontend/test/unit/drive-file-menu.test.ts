/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test, vi } from 'vitest';
import type * as Misskey from 'misskey-js';
import type { MenuItem, MenuParent } from '@/types/menu.js';
import { getDriveFileMenu } from '@/utility/get-drive-file-menu.js';

const mocks = vi.hoisted(() => ({
	editDriveImageFile: vi.fn(),
	watermarkAvailable: true,
	preferences: {
		devMode: false,
		watermarkPresets: [{
			id: 'watermark-preset',
			name: 'ウォーターマークプリセット',
			layers: [],
		}],
		imageFramePresets: [{
			id: 'frame-preset',
			name: 'フレームプリセット',
			params: {
				borderThickness: 0.05,
				borderRadius: 0,
				labelTop: {
					enabled: false,
					scale: 1,
					padding: 0.2,
					textBig: '',
					textSmall: '',
					centered: false,
					withQrCode: false,
				},
				labelBottom: {
					enabled: true,
					scale: 1,
					padding: 0.2,
					textBig: '',
					textSmall: '',
					centered: false,
					withQrCode: false,
				},
				bgColor: [1, 1, 1],
				fgColor: [0, 0, 0],
				font: 'sans-serif',
			},
		}],
	},
}));

vi.mock('@/utility/drive-image-editing.js', () => ({
	editDriveImageFile: mocks.editDriveImageFile,
	isDriveImageEditingSupported: (file: Misskey.entities.DriveFile) => ['image/jpeg', 'image/png', 'image/webp'].includes(file.type),
}));
vi.mock('@/preferences.js', () => ({ prefer: { s: mocks.preferences } }));
vi.mock('@/i.js', () => ({
	get $i() {
		return { policies: { watermarkAvailable: mocks.watermarkAvailable } };
	},
}));
vi.mock('@/utility/drive.js', () => ({ selectDriveFolder: vi.fn() }));
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: vi.fn() }));
vi.mock('@/os.js', () => ({}));

function createDriveFile(type: string): Misskey.entities.DriveFile {
	return {
		id: 'file-id',
		createdAt: new Date().toISOString(),
		name: 'photo.png',
		type,
		size: 100,
		md5: '',
		blurhash: null,
		comment: null,
		isSensitive: false,
		url: 'https://example.test/files/photo.png',
		thumbnailUrl: null,
		folderId: null,
		userId: 'user-id',
		user: null,
	} as unknown as Misskey.entities.DriveFile;
}

function findParentByIcon(items: MenuItem[], icon: string): MenuParent | undefined {
	for (const item of items) {
		if (item instanceof Promise) continue;
		if ('icon' in item && item.icon === icon && item.type === 'parent') return item as MenuParent;
	}
	return undefined;
}

function parentChildren(parent: MenuParent): MenuItem[] {
	if (Array.isArray(parent.children)) return parent.children;
	throw new Error('children is not an array');
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.watermarkAvailable = true;
});

describe('drive file image edit menu', () => {
	test('adds crop, effect, watermark, and frame actions for editable images', () => {
		const file = createDriveFile('image/png');
		const menu = getDriveFileMenu(file);
		const editMenu = findParentByIcon(menu, 'ti ti-photo-edit');

		expect(editMenu).toBeDefined();
		const children = parentChildren(editMenu!);
		expect(children.some(item => !(item instanceof Promise) && 'icon' in item && item.icon === 'ti ti-crop')).toBe(true);
		expect(children.some(item => !(item instanceof Promise) && 'icon' in item && item.icon === 'ti ti-sparkles')).toBe(true);
		expect(findParentByIcon(children, 'ti ti-copyright')).toBeDefined();
		expect(findParentByIcon(children, 'ti ti-device-ipad-horizontal')).toBeDefined();
	});

	test('does not add the image edit menu to unsupported images', () => {
		const menu = getDriveFileMenu(createDriveFile('image/gif'));
		expect(findParentByIcon(menu, 'ti ti-photo-edit')).toBeUndefined();
	});

	test('passes the selected edit operation to the editor', () => {
		const file = createDriveFile('image/png');
		const editMenu = findParentByIcon(getDriveFileMenu(file), 'ti ti-photo-edit')!;
		const crop = parentChildren(editMenu).find(item => !(item instanceof Promise) && 'icon' in item && item.icon === 'ti ti-crop');
		if (crop == null || crop instanceof Promise || !('action' in crop) || crop.action == null) throw new Error('crop action not found');

		crop.action({} as PointerEvent);
		expect(mocks.editDriveImageFile).toHaveBeenCalledWith(file, 'crop');
	});

	test('passes watermark and frame presets to the editor', () => {
		const file = createDriveFile('image/png');
		const editMenu = findParentByIcon(getDriveFileMenu(file), 'ti ti-photo-edit')!;
		const children = parentChildren(editMenu);
		const watermark = findParentByIcon(children, 'ti ti-copyright')!;
		const frame = findParentByIcon(children, 'ti ti-device-ipad-horizontal')!;
		const watermarkPreset = parentChildren(watermark).at(-1);
		const framePreset = parentChildren(frame).at(-1);
		if (watermarkPreset == null || watermarkPreset instanceof Promise || !('action' in watermarkPreset)) throw new Error('watermark preset action not found');
		if (framePreset == null || framePreset instanceof Promise || !('action' in framePreset)) throw new Error('frame preset action not found');

		watermarkPreset.action({} as PointerEvent);
		framePreset.action({} as PointerEvent);

		expect(mocks.editDriveImageFile).toHaveBeenCalledWith(file, 'watermark', { watermarkLayers: mocks.preferences.watermarkPresets[0].layers });
		expect(mocks.editDriveImageFile).toHaveBeenCalledWith(file, 'frame', { imageFrameParams: mocks.preferences.imageFramePresets[0].params });
	});

	test('hides watermark actions when the role does not allow watermarking', () => {
		mocks.watermarkAvailable = false;
		const editMenu = findParentByIcon(getDriveFileMenu(createDriveFile('image/png')), 'ti ti-photo-edit')!;
		expect(findParentByIcon(parentChildren(editMenu), 'ti ti-copyright')).toBeUndefined();
		expect(findParentByIcon(parentChildren(editMenu), 'ti ti-device-ipad-horizontal')).toBeDefined();
	});
});
