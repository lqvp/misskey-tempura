/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { uploadFileMultipart } from '@/utility/upload-multipart.js';

const mocks = vi.hoisted(() => ({
	alert: vi.fn(),
}));

vi.mock('@/i.js', () => ({ $i: { token: 'token' } }));
vi.mock('@/os.js', () => ({ alert: mocks.alert }));
vi.mock('@/i18n.js', () => ({ i18n: { ts: {}, tx: {}, x: {} } }));

function createLargeFile(): File {
	const chunk = new Blob(['x']);
	return {
		size: 96 * 1024 * 1024,
		name: 'large.bin',
		slice: () => chunk,
	} as unknown as File;
}

function requestPath(input: RequestInfo | URL): string {
	return typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

describe('multipart upload cancellation', () => {
	test('aborts in-flight part uploads and releases the server-side multipart upload', async () => {
		let partUploads = 0;
		const paths: string[] = [];
		vi.spyOn(window, 'fetch').mockImplementation((input, init) => {
			const path = requestPath(input);
			paths.push(path);
			if (path.includes('/drive/files/create-multipart-upload')) {
				return Promise.resolve(Response.json({ id: 'upload-id' }));
			}
			if (path.includes('/drive/files/upload-multipart-part')) {
				partUploads++;
				return new Promise<Response>((_resolve, reject) => {
					init?.signal?.addEventListener('abort', () => {
						reject(new DOMException('Upload aborted', 'AbortError'));
					}, { once: true });
				});
			}
			if (path.includes('/drive/files/abort-multipart-upload')) {
				return Promise.resolve(Response.json({}));
			}
			return Promise.reject(new Error(`Unexpected request: ${path}`));
		});

		const controller = new AbortController();
		const uploadPromise = uploadFileMultipart(createLargeFile(), {
			name: 'large.bin',
			signal: controller.signal,
		});
		const rejection = expect(uploadPromise).rejects.toMatchObject({ name: 'AbortError' });

		await vi.waitFor(() => expect(partUploads).toBeGreaterThan(0));
		controller.abort();
		await rejection;

		expect(paths.some(path => path.includes('/drive/files/abort-multipart-upload'))).toBe(true);
	});

	test('releases the reservation when aborted while multipart creation is in flight', async () => {
		let finishCreate!: () => void;
		let createRequests = 0;
		let partUploads = 0;
		let abortRequests = 0;
		vi.spyOn(window, 'fetch').mockImplementation((input) => {
			const path = requestPath(input);
			if (path.includes('/drive/files/create-multipart-upload')) {
				createRequests++;
				return new Promise<Response>((resolve) => {
					finishCreate = () => resolve(Response.json({ id: 'upload-id' }));
				});
			}
			if (path.includes('/drive/files/upload-multipart-part')) {
				partUploads++;
				return Promise.resolve(Response.json({}));
			}
			if (path.includes('/drive/files/abort-multipart-upload')) {
				abortRequests++;
				return Promise.resolve(Response.json({}));
			}
			return Promise.reject(new Error(`Unexpected request: ${path}`));
		});

		const controller = new AbortController();
		const uploadPromise = uploadFileMultipart(createLargeFile(), {
			name: 'large.bin',
			signal: controller.signal,
		});
		const rejection = expect(uploadPromise).rejects.toMatchObject({ name: 'AbortError' });

		await vi.waitFor(() => expect(createRequests).toBe(1));
		controller.abort();
		expect(abortRequests).toBe(0);
		finishCreate();
		await rejection;

		expect(partUploads).toBe(0);
		expect(abortRequests).toBe(1);
	});

	test('does not start multipart creation when already aborted', async () => {
		const fetchSpy = vi.spyOn(window, 'fetch');
		const controller = new AbortController();
		controller.abort();

		await expect(uploadFileMultipart(createLargeFile(), {
			name: 'large.bin',
			signal: controller.signal,
		})).rejects.toMatchObject({ name: 'AbortError' });

		expect(fetchSpy).not.toHaveBeenCalled();
	});
});
