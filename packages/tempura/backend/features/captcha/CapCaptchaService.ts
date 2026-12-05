/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { bindThis } from '@/decorators.js';
import type { MiMeta } from '@/models/Meta.js';

type CapCaptchaErrorCode = 'noResponseProvided' | 'requestFailed' | 'verificationFailed';

export class CapCaptchaVerificationError extends Error {
	public readonly capErrorCode: CapCaptchaErrorCode;
	public readonly cause?: unknown;

	constructor(code: CapCaptchaErrorCode, message: string, cause?: unknown) {
		super(message);
		this.capErrorCode = code;
		this.cause = cause;
		this.name = 'CapCaptchaVerificationError';
	}
}

@Injectable()
export class CapCaptchaService {
	constructor(
		private httpRequestService: HttpRequestService,
	) {
	}

	@bindThis
	public async verify(secret: string, siteKey: string, instanceUrl: string, response: string | null | undefined): Promise<void> {
		if (response == null) {
			throw new CapCaptchaVerificationError('noResponseProvided', 'cap-failed: no response provided');
		}

		const trimmedInstanceUrl = instanceUrl.trim();
		const baseUrl = trimmedInstanceUrl.endsWith('/') ? trimmedInstanceUrl : `${trimmedInstanceUrl}/`;
		const endpointUrl = new URL(`${encodeURIComponent(siteKey)}/siteverify`, baseUrl);
		const result = await this.httpRequestService.send(endpointUrl.toString(), {
			method: 'POST',
			body: JSON.stringify({
				secret,
				response,
			}),
			headers: {
				'Content-Type': 'application/json',
			},
		}, { throwErrorWhenResponseNotOk: false }).catch(err => {
			throw new CapCaptchaVerificationError('requestFailed', `cap-request-failed: ${err}`, err);
		});

		const resp = (await result.json().catch(() => ({}))) as { success?: boolean; error?: string };

		if (!result.ok) {
			throw new CapCaptchaVerificationError(
				result.status >= 500 ? 'requestFailed' : 'verificationFailed',
				`cap-failed: ${resp.error ?? `cap returned ${result.status}`}`,
			);
		}

		if (resp.success !== true) {
			throw new CapCaptchaVerificationError('verificationFailed', `cap-failed: ${resp.error ?? 'verification failed'}`);
		}
	}
}

export function extractCapCaptchaSetting(meta: Pick<MiMeta, 'capSiteKey' | 'capSecretKey' | 'capInstanceUrl'>) {
	return {
		siteKey: meta.capSiteKey,
		secretKey: meta.capSecretKey,
		instanceUrl: meta.capInstanceUrl,
	};
}

export function applyCapCaptchaMetaUpdate(
	metaPartial: Partial<Pick<MiMeta, 'capSiteKey' | 'capSecretKey' | 'capInstanceUrl'>>,
	params?: {
		sitekey?: string | null;
		secret?: string | null;
		instanceUrl?: string | null;
	},
): void {
	if (params?.sitekey !== undefined) metaPartial.capSiteKey = params.sitekey;
	if (params?.secret !== undefined) metaPartial.capSecretKey = params.secret;
	if (params?.instanceUrl !== undefined) metaPartial.capInstanceUrl = params.instanceUrl;
}
