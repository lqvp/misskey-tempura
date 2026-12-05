/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { selectDriveFolder } from '@/utility/drive.js';
import type { MenuItem } from '@/types/menu.js';
import { i18n } from '@/i18n.js';
import { copyToClipboard } from '@/utility/copy-to-clipboard.js';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { prefer } from '@/preferences.js';
import { globalEvents } from '@/events.js';
import { $i } from '@/i.js';
import { editDriveImageFile, isDriveImageEditingSupported } from '@tempura/frontend/utility/drive-image-editing.js';

function rename(file: Misskey.entities.DriveFile) {
	os.inputText({
		title: i18n.ts.renameFile,
		placeholder: i18n.ts.inputNewFileName,
		default: file.name,
	}).then(({ canceled, result: name }) => {
		if (canceled) return;
		misskeyApi('drive/files/update', {
			fileId: file.id,
			name: name,
		}).then(updated => {
			globalEvents.emit('driveFilesUpdated', [updated]);
		});
	});
}

async function describe(file: Misskey.entities.DriveFile) {
	const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkFileCaptionEditWindow.vue').then(x => x.default), {
		default: file.comment ?? '',
		file: file,
	}, {
		done: caption => {
			misskeyApi('drive/files/update', {
				fileId: file.id,
				comment: caption.length === 0 ? null : caption,
			}).then(updated => {
				globalEvents.emit('driveFilesUpdated', [updated]);
			});
		},
		closed: () => dispose(),
	});
}

function move(file: Misskey.entities.DriveFile) {
	selectDriveFolder(null).then(({ canceled, folders }) => {
		if (canceled) return;
		misskeyApi('drive/files/update', {
			fileId: file.id,
			folderId: folders[0] ? folders[0].id : null,
		}).then(updated => {
			globalEvents.emit('driveFilesUpdated', [updated]);
		});
	});
}

function toggleSensitive(file: Misskey.entities.DriveFile) {
	misskeyApi('drive/files/update', {
		fileId: file.id,
		isSensitive: !file.isSensitive,
	}).then(updated => {
		globalEvents.emit('driveFilesUpdated', [updated]);
	}).catch(err => {
		os.alert({
			type: 'error',
			title: i18n.ts.error,
			text: err.message,
		});
	});
}

function copyUrl(file: Misskey.entities.DriveFile) {
	copyToClipboard(file.url);
}

/*
function addApp() {
	alert('not implemented yet');
}
*/
async function deleteFile(file: Misskey.entities.DriveFile) {
	const { canceled } = await os.confirm({
		type: 'warning',
		text: i18n.tsx.driveFileDeleteConfirm({ name: file.name }),
	});
	if (canceled) return;

	await os.apiWithDialog('drive/files/delete', {
		fileId: file.id,
	});

	globalEvents.emit('driveFilesDeleted', [file]);
}

/** 自分のドライブファイルを操作する際のメニュー */
export function getDriveFileMenu(file: Misskey.entities.DriveFile, folder?: Misskey.entities.DriveFolder | null): MenuItem[] {
	const menuItems: MenuItem[] = [];

	menuItems.push({
		type: 'link',
		to: `/my/drive/file/${file.id}`,
		text: i18n.ts._fileViewer.title,
		icon: 'ti ti-info-circle',
	}, { type: 'divider' }, {
		text: i18n.ts.rename,
		icon: 'ti ti-forms',
		action: () => rename(file),
	}, {
		text: i18n.ts.move,
		icon: 'ti ti-folder-symlink',
		action: () => move(file),
	}, {
		text: file.isSensitive ? i18n.ts.unmarkAsSensitive : i18n.ts.markAsSensitive,
		icon: file.isSensitive ? 'ti ti-eye' : 'ti ti-eye-exclamation',
		action: () => toggleSensitive(file),
	}, {
		text: i18n.ts.describeFile,
		icon: 'ti ti-text-caption',
		action: () => describe(file),
	});

	if (isDriveImageEditingSupported(file)) {
		const imageEditChildren: MenuItem[] = [{
			icon: 'ti ti-crop',
			text: i18n.ts.cropImage,
			action: () => editDriveImageFile(file, 'crop'),
		}, {
			icon: 'ti ti-sparkles',
			text: i18n.ts._imageEffector.title,
			action: () => editDriveImageFile(file, 'effect'),
		}];

		if ($i?.policies.watermarkAvailable) {
			imageEditChildren.push({
				type: 'parent',
				icon: 'ti ti-copyright',
				text: i18n.ts.watermark,
				children: [{
					icon: 'ti ti-pencil',
					text: i18n.ts.edit,
					action: () => editDriveImageFile(file, 'watermark'),
				}, {
					type: 'divider',
				}, {
					type: 'label',
					text: i18n.ts.presets,
				}, ...prefer.s.watermarkPresets.map(preset => ({
					icon: 'ti ti-copyright',
					text: preset.name,
					action: () => editDriveImageFile(file, 'watermark', { watermarkLayers: preset.layers }),
				}))],
			});
		}

		imageEditChildren.push({
			type: 'parent',
			icon: 'ti ti-device-ipad-horizontal',
			text: i18n.ts.frame,
			children: [{
				icon: 'ti ti-pencil',
				text: i18n.ts.edit,
				action: () => editDriveImageFile(file, 'frame'),
			}, {
				type: 'divider',
			}, {
				type: 'label',
				text: i18n.ts.presets,
			}, ...prefer.s.imageFramePresets.map(preset => ({
				icon: 'ti ti-device-ipad-horizontal',
				text: preset.name,
				action: () => editDriveImageFile(file, 'frame', { imageFrameParams: preset.params }),
			}))],
		});

		menuItems.push({
			type: 'parent',
			icon: 'ti ti-photo-edit',
			text: i18n.ts._uploader.editImage,
			caption: i18n.ts._driveImageEditor.saveAsCopy,
			children: imageEditChildren,
		});
	}

	menuItems.push({ type: 'divider' }, {
		text: i18n.ts.createNoteFromTheFile,
		icon: 'ti ti-pencil',
		action: () => os.post({
			initialFiles: [file],
			instant: true,
		}),
	}, {
		text: i18n.ts.copyUrl,
		icon: 'ti ti-link',
		action: () => copyUrl(file),
	}, {
		type: 'a',
		href: file.url,
		target: '_blank',
		text: i18n.ts.download,
		icon: 'ti ti-download',
		download: file.name,
	}, { type: 'divider' }, {
		text: i18n.ts.delete,
		icon: 'ti ti-trash',
		danger: true,
		action: () => deleteFile(file),
	});

	if (prefer.s.devMode) {
		menuItems.push({ type: 'divider' }, {
			icon: 'ti ti-hash',
			text: i18n.ts.copyFileId,
			action: () => {
				copyToClipboard(file.id);
			},
		});
	}

	return menuItems;
}
