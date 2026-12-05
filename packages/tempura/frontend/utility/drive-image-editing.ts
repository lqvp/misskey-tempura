/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import type { WatermarkLayers } from '@/utility/watermark/WatermarkRenderer.js';
import type { ImageFrameParams } from '@/utility/image-frame-renderer/ImageFrameRenderer.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import { uploadFile } from '@/utility/drive.js';
import { getProxiedImageUrl } from '@/utility/media-proxy.js';
import { deepClone } from '@/utility/clone.js';
import { renderImageFrame, renderWatermarkImage } from '@tempura/frontend/utility/image-editing.js';

export const DRIVE_IMAGE_EDITING_SUPPORTED_TYPES = [
	'image/jpeg',
	'image/png',
	'image/webp',
];

export function isDriveImageEditingSupported(file: Misskey.entities.DriveFile): boolean {
	return DRIVE_IMAGE_EDITING_SUPPORTED_TYPES.includes(file.type);
}

async function fetchDriveImageAsFile(driveFile: Misskey.entities.DriveFile): Promise<File> {
	const response = await window.fetch(getProxiedImageUrl(driveFile.url, undefined, true));
	if (!response.ok) throw new Error(`Failed to fetch drive image: ${response.status}`);

	const blob = await response.blob();
	const type = DRIVE_IMAGE_EDITING_SUPPORTED_TYPES.includes(blob.type) ? blob.type : driveFile.type;
	return new File([blob], driveFile.name, { type });
}

function openCropper(imageFile: File): Promise<File | null> {
	return new Promise((resolve, reject) => {
		let result: File | null = null;
		let dispose = () => {};
		os.popupAsyncWithDialog(import('@/components/MkCropperDialog.vue').then(x => x.default), {
			imageFile,
			aspectRatio: null,
		}, {
			ok: file => {
				result = file as File;
			},
			closed: () => {
				dispose();
				resolve(result);
			},
		}).then(d => dispose = d.dispose, reject);
	});
}

function openImageEffector(imageFile: File): Promise<File | null> {
	return new Promise((resolve, reject) => {
		let result: File | null = null;
		let dispose = () => {};
		os.popupAsyncWithDialog(import('@/components/MkImageEffectorDialog.vue').then(x => x.default), {
			image: imageFile,
		}, {
			ok: file => {
				result = file;
			},
			closed: () => {
				dispose();
				resolve(result);
			},
		}).then(d => dispose = d.dispose, reject);
	});
}

function openWatermarkEditor(imageFile: File, layers: WatermarkLayers | null): Promise<WatermarkLayers | null> {
	return new Promise((resolve, reject) => {
		let result: WatermarkLayers | null = null;
		let dispose = () => {};
		os.popupAsyncWithDialog(import('@/components/MkWatermarkEditorDialog.vue').then(x => x.default), {
			layers: deepClone(layers),
			image: imageFile,
		}, {
			ok: editedLayers => {
				result = editedLayers;
			},
			closed: () => {
				dispose();
				resolve(result);
			},
		}).then(d => dispose = d.dispose, reject);
	});
}

function openImageFrameEditor(imageFile: File, params: ImageFrameParams | null, driveFile: Misskey.entities.DriveFile): Promise<ImageFrameParams | null> {
	return new Promise((resolve, reject) => {
		let result: ImageFrameParams | null = null;
		let dispose = () => {};
		os.popupAsyncWithDialog(import('@/components/MkImageFrameEditorDialog.vue').then(x => x.default), {
			params: deepClone(params),
			image: imageFile,
			imageCaption: driveFile.comment ?? null,
			imageFilename: driveFile.name,
		}, {
			ok: editedParams => {
				result = editedParams;
			},
			closed: () => {
				dispose();
				resolve(result);
			},
		}).then(d => dispose = d.dispose, reject);
	});
}

function getEditedFileName(driveFile: Misskey.entities.DriveFile, editedImage: File | Blob): string {
	const extension = editedImage.type === 'image/jpeg' ? 'jpg' : editedImage.type === 'image/webp' ? 'webp' : 'png';
	const baseName = driveFile.name.replace(/\.[^/.]+$/, '') || 'image';
	return `${baseName}-edited.${extension}`;
}

async function saveEditedImage(driveFile: Misskey.entities.DriveFile, editedImage: File | Blob): Promise<Misskey.entities.DriveFile | null> {
	const closeWaiting = os.waiting();

	try {
		const name = getEditedFileName(driveFile, editedImage);
		const file = editedImage instanceof File ? editedImage : new File([editedImage], name, { type: editedImage.type || 'image/png' });
		const { filePromise } = uploadFile(file, {
			name,
			folderId: driveFile.folderId,
			isSensitive: driveFile.isSensitive,
			caption: driveFile.comment ?? null,
		});
		const uploaded = await filePromise;
		closeWaiting({ success: true });
		return uploaded;
	} catch (err) {
		console.error('Failed to save edited drive image', err);
		closeWaiting();
		os.alert({
			type: 'error',
			text: i18n.ts._driveImageEditor.failedToSaveImage,
		});
		return null;
	}
}

export type DriveImageEditOperation = 'crop' | 'effect' | 'watermark' | 'frame';

export async function editDriveImageFile(driveFile: Misskey.entities.DriveFile, operation: DriveImageEditOperation, options: {
	watermarkLayers?: WatermarkLayers | null;
	imageFrameParams?: ImageFrameParams | null;
} = {}): Promise<Misskey.entities.DriveFile | null> {
	const closeLoading = os.waiting();
	let imageFile: File;

	try {
		imageFile = await fetchDriveImageAsFile(driveFile);
	} catch (err) {
		console.error('Failed to load drive image', err);
		os.alert({
			type: 'error',
			text: i18n.ts._driveImageEditor.failedToLoadImage,
		});
		return null;
	} finally {
		closeLoading();
	}

	let editedImage: File | Blob | null = null;

	try {
		if (operation === 'crop') {
			editedImage = await openCropper(imageFile);
		} else if (operation === 'effect') {
			editedImage = await openImageEffector(imageFile);
		} else if (operation === 'watermark') {
			const layers = await openWatermarkEditor(imageFile, options.watermarkLayers ?? null);
			if (layers != null && layers.length > 0) {
				const closeRendering = os.waiting();
				try {
					editedImage = await renderWatermarkImage(imageFile, layers);
				} finally {
					closeRendering();
				}
			}
		} else if (operation === 'frame') {
			const params = await openImageFrameEditor(imageFile, options.imageFrameParams ?? null, driveFile);
			if (params != null) {
				const closeRendering = os.waiting();
				try {
					editedImage = await renderImageFrame(imageFile, params, {
						caption: driveFile.comment ?? null,
						filename: driveFile.name,
					});
				} finally {
					closeRendering();
				}
			}
		}
	} catch (err) {
		console.error('Failed to edit drive image', err);
		os.alert({
			type: 'error',
			text: i18n.ts._driveImageEditor.failedToEditImage,
		});
		return null;
	}

	if (editedImage == null) return null;
	return saveEditedImage(driveFile, editedImage);
}
