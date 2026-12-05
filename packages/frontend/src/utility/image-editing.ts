/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { WatermarkLayers } from '@/utility/watermark/WatermarkRenderer.js';
import type { ImageFrameParams } from '@/utility/image-frame-renderer/ImageFrameRenderer.js';

async function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
	return new Promise((resolve, reject) => {
		canvas.toBlob(blob => {
			if (blob == null) {
				reject(new Error('Failed to convert canvas to blob'));
			} else {
				resolve(blob);
			}
		}, 'image/png');
	});
}

export async function renderWatermarkImage(imageFile: File | Blob, layers: WatermarkLayers): Promise<Blob> {
	const imageBitmap = await window.createImageBitmap(imageFile);
	const canvas = window.document.createElement('canvas');
	const { WatermarkRenderer } = await import('@/utility/watermark/WatermarkRenderer.js');
	const renderer = new WatermarkRenderer({
		canvas,
		renderWidth: imageBitmap.width,
		renderHeight: imageBitmap.height,
		image: imageBitmap,
	});

	try {
		await renderer.render(layers);
		return await canvasToBlob(canvas);
	} finally {
		renderer.destroy();
		imageBitmap.close();
	}
}

export async function renderImageFrame(imageFile: File | Blob, params: ImageFrameParams, options: {
	caption?: string | null;
	filename?: string | null;
	exifSource?: File | Blob;
} = {}): Promise<Blob> {
	const imageBitmap = await window.createImageBitmap(imageFile);
	const canvas = window.document.createElement('canvas');
	const [{ ImageFrameRenderer }, ExifReader] = await Promise.all([
		import('@/utility/image-frame-renderer/ImageFrameRenderer.js'),
		import('exifreader'),
	]);

	let exif = null;
	try {
		exif = await ExifReader.load(await (options.exifSource ?? imageFile).arrayBuffer());
	} catch {
		// EXIFが読めない画像でもフレーム自体は付けられるようにする
	}

	const renderer = new ImageFrameRenderer({
		canvas,
		image: imageBitmap,
		exif,
		caption: options.caption ?? null,
		filename: options.filename ?? null,
	});

	try {
		await renderer.render(params);
		return await canvasToBlob(canvas);
	} finally {
		renderer.destroy();
		imageBitmap.close();
	}
}
