/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createApp, defineComponent, markRaw } from 'vue';
import type { App } from 'vue';
import { useUploader } from '@/composables/use-uploader.js';
import type { MenuButton, MenuParent, MenuRadioOption } from '@/types/menu.js';

const mocks = vi.hoisted(() => ({
	resize: vi.fn(),
	animated: vi.fn(),
	close: vi.fn(),
	uploadFile: vi.fn(),
	cropImageFile: vi.fn(),
	conversionInit: vi.fn(),
	conversionExecute: vi.fn(),
	conversionCancel: vi.fn(),
	settings: {
		keepOriginalFilename: true,
		defaultImageCompressionLevel: 1,
		defaultVideoCompressionLevel: 0,
		watermarkPresets: [],
		imageFramePresets: [],
	},
}));

vi.mock('@misskey-dev/browser-image-resizer', () => ({ readAndCompressImage: mocks.resize }));
vi.mock('is-file-animated', () => ({ default: mocks.animated }));
vi.mock('@/preferences.js', () => ({ prefer: { s: mocks.settings } }));
vi.mock('@/i.js', () => ({ ensureSignin: () => ({ policies: { watermarkAvailable: false } }) }));
vi.mock('@/os.js', () => ({ cropImageFile: mocks.cropImageFile }));
vi.mock('@/utility/drive.js', () => ({ uploadFile: mocks.uploadFile, UploadAbortedError: class extends Error {} }));
vi.mock('@/utility/isWebpSupported.js', () => ({ isWebpSupported: () => true }));
vi.mock('mediabunny', () => ({
	BlobSource: class {
		constructor(public blob: Blob) {}
	},
	Input: class {
		constructor(public options: unknown) {}
	},
	Output: class {
		target: { buffer?: ArrayBuffer };
		format: { mimeType: string };
		constructor(options: { target: { buffer?: ArrayBuffer }; format: { mimeType: string } }) {
			this.target = options.target;
			this.format = options.format;
		}
	},
	BufferTarget: class {
		buffer = new ArrayBuffer(4);
	},
	Mp4OutputFormat: class {
		mimeType = 'video/mp4';
	},
	ALL_FORMATS: [],
	QUALITY_VERY_HIGH: 'very-high',
	QUALITY_MEDIUM: 'medium',
	QUALITY_VERY_LOW: 'very-low',
	Conversion: { init: mocks.conversionInit },
}));

let app: App;
let uploader: ReturnType<typeof useUploader>;

beforeEach(() => {
	vi.clearAllMocks();
	mocks.settings.defaultImageCompressionLevel = 1;
	mocks.animated.mockResolvedValue(false);
	mocks.resize.mockImplementation(() => Promise.resolve(new Blob(['small'], { type: 'image/webp' })));
	mocks.conversionInit.mockReset();
	mocks.conversionExecute.mockReset();
	mocks.conversionCancel.mockReset();
	mocks.conversionExecute.mockResolvedValue(undefined);
	mocks.conversionInit.mockResolvedValue({
		execute: mocks.conversionExecute,
		cancel: mocks.conversionCancel,
		onProgress: null,
	});
	vi.spyOn(window, 'createImageBitmap').mockResolvedValue({ width: 10, height: 10, close: mocks.close } as unknown as ImageBitmap);
	vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
	vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
	app = createApp(defineComponent({
		setup() {
			uploader = useUploader();
			return () => null;
		},
	}));
	app.mount(document.createElement('div'));
});

afterEach(() => {
	app.unmount();
	vi.restoreAllMocks();
});

async function addImage() {
	const file = new File(['x'.repeat(100)], 'photo.png', { type: 'image/png' });
	uploader.addFiles([file]);
	await vi.waitFor(() => expect(uploader.items.value.at(-1)?.preprocessing).toBe(false));
	return { file, item: uploader.items.value.at(-1)! };
}

async function addVideo() {
	const file = new File(['x'.repeat(100)], 'video.mp4', { type: 'video/mp4' });
	uploader.addFiles([file]);
	await vi.waitFor(() => expect(uploader.items.value.at(-1)?.preprocessing).toBe(false));
	return { file, item: uploader.items.value.at(-1)! };
}

describe('uploader image preprocessing', () => {
	test('does not process an empty file selection', () => {
		uploader.addFiles([]);
		expect(uploader.items.value).toEqual([]);
		expect(mocks.animated).not.toHaveBeenCalled();
		expect(mocks.resize).not.toHaveBeenCalled();
	});

	test('loads compression on demand and keeps the compressed result', async () => {
		expect(mocks.resize).not.toHaveBeenCalled();
		const { file, item } = await addImage();
		expect(mocks.animated).toHaveBeenCalledWith(file);
		expect(mocks.resize).toHaveBeenCalledWith(file, expect.objectContaining({ maxWidth: 2000, mimeType: 'image/webp' }));
		expect(item.compressedSize).toBe(5);
		expect(item.suffix).toBe('.webp');
		expect(mocks.close).not.toHaveBeenCalled();
	});

	test('skips animation detection and resizing when compression is disabled', async () => {
		mocks.settings.defaultImageCompressionLevel = 0;
		const { file, item } = await addImage();
		expect(mocks.animated).not.toHaveBeenCalled();
		expect(mocks.resize).not.toHaveBeenCalled();
		expect(item.preprocessedFile).toBe(file);
	});

	test('does not resize animated images', async () => {
		mocks.animated.mockResolvedValue(true);
		await addImage();
		expect(mocks.resize).not.toHaveBeenCalled();
	});

	test('retains the original file when resizing fails', async () => {
		const error = new Error('resize failed');
		mocks.resize.mockRejectedValueOnce(error);
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { file, item } = await addImage();
		expect(log).toHaveBeenCalledWith('Failed to resize image', error);
		expect(item.preprocessedFile).toBe(file);
		expect(mocks.close).not.toHaveBeenCalled();
	});

	test('waits for preprocessing before uploading the processed file', async () => {
		let finishResize!: (blob: Blob) => void;
		mocks.resize.mockImplementationOnce(() => new Promise<Blob>((resolve) => {
			finishResize = resolve;
		}));
		mocks.uploadFile.mockImplementation(() => ({
			filePromise: Promise.resolve({ id: 'uploaded' }),
			abort: vi.fn(),
		}));

		uploader.addFiles([new File(['x'.repeat(100)], 'photo.png', { type: 'image/png' })]);
		await vi.waitFor(() => expect(mocks.resize).toHaveBeenCalled());

		const uploadPromise = uploader.upload();
		expect(mocks.uploadFile).not.toHaveBeenCalled();

		finishResize(new Blob(['small'], { type: 'image/webp' }));
		await uploadPromise;

		expect(mocks.uploadFile).toHaveBeenCalledTimes(1);
		expect(mocks.uploadFile.mock.calls[0][0]).toBeInstanceOf(Blob);
	});

	test('does not upload when preprocessing is aborted while upload waits', async () => {
		let finishResize!: (blob: Blob) => void;
		mocks.resize.mockImplementationOnce(() => new Promise<Blob>((resolve) => {
			finishResize = resolve;
		}));
		mocks.uploadFile.mockImplementation(() => ({
			filePromise: Promise.resolve({ id: 'uploaded' }),
			abort: vi.fn(),
		}));

		uploader.addFiles([new File(['x'.repeat(100)], 'photo.png', { type: 'image/png' })]);
		await vi.waitFor(() => expect(mocks.resize).toHaveBeenCalled());

		const uploadPromise = uploader.upload();
		uploader.abortAll();
		finishResize(new Blob(['small'], { type: 'image/webp' }));
		await uploadPromise;

		expect(mocks.uploadFile).not.toHaveBeenCalled();
	});

	test('ignores a late successful upload after abort', async () => {
		let finishUpload!: (file: unknown) => void;
		const abort = vi.fn();
		mocks.uploadFile.mockImplementationOnce(() => ({
			filePromise: new Promise((resolve) => {
				finishUpload = resolve;
			}),
			abort,
		}));
		const itemUploaded = vi.fn();
		uploader.events.on('itemUploaded', itemUploaded);

		const { item } = await addImage();
		const uploadPromise = uploader.upload();
		await vi.waitFor(() => expect(mocks.uploadFile).toHaveBeenCalled());

		uploader.abortAll();
		expect(abort).toHaveBeenCalled();
		finishUpload({ id: 'late-upload' });
		await uploadPromise;

		expect(item.uploaded).toBeNull();
		expect(itemUploaded).not.toHaveBeenCalled();
	});

	test('uses the edited preprocessing result when retrying after upload abort', async () => {
		let finishUpload!: (file: unknown) => void;
		mocks.uploadFile.mockImplementationOnce(() => ({
			filePromise: new Promise((resolve) => {
				finishUpload = resolve;
			}),
			abort: vi.fn(),
		}));

		const { item } = await addImage();
		const stalePreprocessedFile = item.preprocessedFile;
		const uploadPromise = uploader.upload();
		await vi.waitFor(() => expect(mocks.uploadFile).toHaveBeenCalled());
		uploader.abortAll();
		finishUpload({ id: 'late-upload' });
		await uploadPromise;

		const croppedFile = new File(['cropped'.repeat(20)], 'photo.png', { type: 'image/png' });
		mocks.cropImageFile.mockResolvedValue(croppedFile);
		const editMenu = uploader.getMenu(item).find(menuItem => (menuItem as MenuParent).type === 'parent' && (menuItem as MenuParent).icon === 'ti ti-photo-edit') as MenuParent | undefined;
		if (editMenu == null) throw new Error('edit menu not found');
		const cropMenu = (editMenu.children as MenuButton[]).find(menuItem => menuItem.icon === 'ti ti-crop');
		if (cropMenu == null) throw new Error('crop menu not found');
		await cropMenu.action({} as PointerEvent);

		const editedItem = uploader.items.value.find(x => x.id === item.id)!;
		await vi.waitFor(() => expect(editedItem.preprocessing).toBe(false));
		expect(mocks.resize.mock.calls.at(-1)?.[0]).toBe(croppedFile);
		expect(editedItem.preprocessedFile).toBeDefined();
		expect(editedItem.preprocessedFile).not.toBe(stalePreprocessedFile);

		mocks.uploadFile.mockClear();
		mocks.uploadFile.mockImplementation(() => ({
			filePromise: Promise.resolve({ id: 'uploaded' }),
			abort: vi.fn(),
		}));
		await uploader.upload();
		expect(mocks.uploadFile).toHaveBeenCalledWith(editedItem.preprocessedFile, expect.anything());
	});

	test('restores the previous compressed video when recompression is aborted', async () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { item } = await addVideo();
		const previousCompressed = markRaw(new Blob(['compressed'], { type: 'video/mp4' }));
		item.preprocessedFile = previousCompressed;
		item.compressedSize = previousCompressed.size;
		item.suffix = '.mp4';
		item.compressionLevel = 1;

		let rejectExecute!: (err: Error) => void;
		mocks.conversionExecute.mockImplementation(() => new Promise((_resolve, reject) => {
			rejectExecute = reject;
		}));
		mocks.conversionCancel.mockImplementation(() => {
			rejectExecute(new Error('cancelled'));
		});

		const compressionMenu = uploader.getMenu(item).find(menuItem => (menuItem as MenuParent).type === 'parent' && (menuItem as MenuParent).icon === 'ti ti-leaf') as MenuParent | undefined;
		if (compressionMenu == null) throw new Error('compression menu not found');
		const highCompression = (compressionMenu.children as MenuRadioOption[]).filter(menuItem => menuItem.type === 'radioOption').at(-1);
		if (highCompression == null) throw new Error('high compression menu not found');
		highCompression.action({} as PointerEvent);

		await vi.waitFor(() => expect(mocks.conversionInit).toHaveBeenCalled());
		await vi.waitFor(() => expect(item.abortPreprocess).not.toBeNull());
		item.abortPreprocess!();
		await vi.waitFor(() => expect(item.compressionLevel).toBe(1));

		expect(item.preprocessedFile).toBe(previousCompressed);
		expect(item.compressedSize).toBe(previousCompressed.size);

		mocks.uploadFile.mockImplementation(() => ({
			filePromise: Promise.resolve({ id: 'uploaded' }),
			abort: vi.fn(),
		}));
		await uploader.upload();
		expect(mocks.uploadFile).toHaveBeenCalledWith(previousCompressed, expect.anything());
		expect(log).toHaveBeenCalledWith('Failed to preprocess video', expect.anything());
	});

	test('removing a stale item does not remove the latest current item', async () => {
		const first = await addImage();
		const second = await addImage();

		uploader.removeItem(first.item);
		uploader.removeItem(first.item);

		expect(uploader.items.value.map(item => item.id)).toEqual([second.item.id]);
	});
});
