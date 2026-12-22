/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { URL, domainToASCII } from 'node:url';

export type DeliveryTargets = {
	mode: 'include' | 'exclude';
	hosts: string[];
};

function canonicalizeUrlHost(url: URL): string | null {
	const hostname = domainToASCII(url.hostname.toLowerCase().replace(/\.+$/, ''));
	if (hostname === '') return null;
	return url.port === '' ? hostname : `${hostname}:${url.port}`;
}

/**
 * deliveryTargets で使うホスト表記を正規化する。
 * スキームを持たない入力は https として解釈するため、既定ポート :443 は落とし、
 * それ以外のポートは別インスタンスと区別できるように残す。
 */
export function normalizeDeliveryTargetHost(host: string): string | null {
	const value = host.trim();
	if (value === '' || /[\s/?#@\\]/.test(value)) return null;

	try {
		return canonicalizeUrlHost(new URL(`https://${value}`));
	} catch {
		return null;
	}
}

/**
 * ポートを除いたホスト名を返す。ドメイン単位の許可/拒否判定に使う。
 */
export function normalizeDeliveryTargetHostname(host: string): string | null {
	const normalized = normalizeDeliveryTargetHost(host);
	if (normalized == null) return null;
	try {
		const hostname = domainToASCII(new URL(`https://${normalized}`).hostname.toLowerCase());
		return hostname === '' ? null : hostname;
	} catch {
		return null;
	}
}

/**
 * ActivityPub の URL (inbox, keyId など) から deliveryTargets と同じホスト表記を得る。
 */
export function normalizeDeliveryTargetHostFromUrl(urlValue: string): string | null {
	try {
		const url = new URL(urlValue);
		if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
		return canonicalizeUrlHost(url);
	} catch {
		return null;
	}
}

/**
 * deliveryTargets の hosts を正規化し、無効な値を除いて重複を取り除く。
 * 既存ノートに未正規化の hosts が残っていても、配送判定では常にこの形を使う。
 */
export function normalizeDeliveryTargets(deliveryTargets: DeliveryTargets | null | undefined): DeliveryTargets | null {
	if (deliveryTargets == null || !Array.isArray(deliveryTargets.hosts)) return null;

	const hosts = new Set<string>();
	for (const host of deliveryTargets.hosts) {
		const normalized = normalizeDeliveryTargetHost(host);
		if (normalized != null) hosts.add(normalized);
	}

	return {
		mode: deliveryTargets.mode,
		hosts: [...hosts],
	};
}

/**
 * 正規化済み deliveryTargets に基づく判定を再利用できる形で返す。
 * include モードでは hosts に一致するホストだけを許可し、ホストを特定できない相手は不許可とする。
 * exclude モードでは hosts に一致するホストを拒否し、ホストを特定できない相手は許可する。
 */
export function createDeliveryTargetPolicy(deliveryTargetsInput: DeliveryTargets | null | undefined) {
	const deliveryTargets = normalizeDeliveryTargets(deliveryTargetsInput);
	if (deliveryTargets == null) return null;

	const hosts = new Set(deliveryTargets.hosts);

	return {
		deliveryTargets,
		hosts,
		allowsHost(host: string | null): boolean {
			const normalizedHost = host == null ? null : normalizeDeliveryTargetHost(host);
			const matched = normalizedHost != null && hosts.has(normalizedHost);
			return deliveryTargets.mode === 'include' ? matched : !matched;
		},
	};
}
