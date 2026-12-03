/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const defaultContentSecurityPolicy = [
	"script-src 'self' https://esm.sh https://challenges.cloudflare.com https://hcaptcha.com https://*.hcaptcha.com https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/ https://www.recaptcha.net/recaptcha/",
	"worker-src 'self' blob:",
	"base-uri 'self'",
	"object-src 'none'",
].join('; ');

export function getContentSecurityPolicy(configuredPolicy: string | undefined): string {
	const trimmedPolicy = configuredPolicy?.replace(/[\r\n]+/g, ' ').trim();
	return trimmedPolicy != null && trimmedPolicy !== '' ? trimmedPolicy : defaultContentSecurityPolicy;
}
