/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { toPng } from 'html-to-image';
import { fetchAsDataUri } from '@/utility/fetch-as-data-uri.js';
import { getProxiedImageUrl } from '@/utility/media-proxy.js';

const dummyImage = '/client-assets/dummy.png';
const imageFetchTimeoutMs = 5000;

function nextFrame(): Promise<void> {
	return new Promise(resolve => window.requestAnimationFrame(() => resolve()));
}

function dataUrlToBlob(dataUrl: string): Blob {
	const [header, body] = dataUrl.split(',');
	const mime = /^data:([^;]+)/.exec(header)?.[1] ?? 'image/png';
	const binary = window.atob(body);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return new Blob([bytes], { type: mime });
}

async function inlineImages(root: HTMLElement): Promise<() => void> {
	const restorers: (() => void)[] = [];
	const images = [...root.querySelectorAll('img')];

	await Promise.all(images.map(async image => {
		const src = image.getAttribute('src');
		if (src == null || src.startsWith('data:')) return;

		const originalSrc = src;
		const originalSrcset = image.getAttribute('srcset');
		restorers.push(() => {
			image.setAttribute('src', originalSrc);
			if (originalSrcset == null) image.removeAttribute('srcset');
			else image.setAttribute('srcset', originalSrcset);
		});

		try {
			const url = new URL(src, window.location.href);
			const fetchUrl = ['http:', 'https:'].includes(url.protocol) && url.origin !== window.location.origin
				? getProxiedImageUrl(url.href, undefined, true)
				: src;
			image.removeAttribute('srcset');
			const controller = new AbortController();
			const timeout = window.setTimeout(() => controller.abort(), imageFetchTimeoutMs);
			try {
				image.src = await fetchAsDataUri(fetchUrl, controller.signal);
			} finally {
				window.clearTimeout(timeout);
			}
		} catch {
			image.removeAttribute('srcset');
			image.src = dummyImage;
		}
	}));

	await nextFrame();
	return () => restorers.forEach(restore => restore());
}

async function replaceVideos(root: HTMLElement): Promise<() => void> {
	const replacements: { video: HTMLVideoElement; replacement: HTMLImageElement }[] = [];

	await Promise.all([...root.querySelectorAll('video')].map(async video => {
		const replacement = window.document.createElement('img');
		replacement.className = video.className;
		replacement.style.cssText = video.style.cssText;
		replacement.alt = '';
		replacement.src = dummyImage;

		const width = Math.max(1, Math.round(video.clientWidth || video.videoWidth || 1));
		const height = Math.max(1, Math.round(video.clientHeight || video.videoHeight || 1));

		let captured = false;
		try {
			const source = video.currentSrc || video.src;
			const isSameOrigin = new URL(source, window.location.href).origin === window.location.origin;
			if (isSameOrigin) {
				if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
					await Promise.race([
						new Promise<void>(resolve => {
							video.addEventListener('loadeddata', () => resolve(), { once: true });
							video.load();
						}),
						new Promise<void>(resolve => window.setTimeout(resolve, 3000)),
					]);
				}

				if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0 && video.videoHeight > 0) {
					const canvas = window.document.createElement('canvas');
					canvas.width = width;
					canvas.height = height;
					const context = canvas.getContext('2d');
					if (context != null) {
						context.drawImage(video, 0, 0, width, height);
						replacement.src = canvas.toDataURL('image/png');
						captured = true;
					}
				}
			}

			if (!captured && video.poster) {
				replacement.src = video.poster;
			}
		} catch {
			// 動画の静止画化に失敗した場合はダミー画像のままにする
		}

		video.parentNode?.replaceChild(replacement, video);
		replacements.push({ video, replacement });
	}));

	return () => {
		for (const { video, replacement } of replacements) {
			replacement.parentNode?.replaceChild(video, replacement);
		}
	};
}

export async function captureElementAsPng(element: HTMLElement, canvasWidth = 1080): Promise<Blob> {
	const restoreVideos = await replaceVideos(element);
	const restoreImages = await inlineImages(element);
	try {
		const render = () => toPng(element, {
			pixelRatio: canvasWidth / Math.max(1, element.offsetWidth),
			cacheBust: false,
		});

		// WebKit 系では初回の描画でフォントや画像が間に合わないことがあるため、2回目を採用する
		await render();
		await nextFrame();
		return dataUrlToBlob(await render());
	} finally {
		restoreImages();
		restoreVideos();
	}
}
