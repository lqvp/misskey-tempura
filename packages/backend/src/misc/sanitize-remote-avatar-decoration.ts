/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { MiUser } from '@/models/User.js';

/** `i/update` の paramDef と同じ上限 */
export const MAX_REMOTE_AVATAR_DECORATIONS = 16;

/** avatar_decoration.id の列長 (varchar(32)) */
const MAX_ID_LENGTH = 32;

/** avatar_decoration.url の列長 (varchar(1024)) */
const MAX_URL_LENGTH = 1024;

function clampNumber(value: unknown, min: number, max: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
	return Math.min(max, Math.max(min, value));
}

export type SanitizedRemoteAvatarDecoration = {
	url: string;
	decoration: MiUser['avatarDecorations'][number];
};

export type SanitizedRemoteAvatarDecorationCatalogEntry = {
	id: string;
	name: string;
	description: string;
	category: string | null;
	host: string | null;
	url: string | null;
};

/**
 * リモートサーバーの users/show が返したデコレーション 1 件を検証し、保存してよい形に整える。
 * 不正な要素は null を返す。数値は `i/update` と同じ範囲に丸め、未知のフィールドは捨てる。
 */
export function sanitizeRemoteAvatarDecoration(raw: unknown): SanitizedRemoteAvatarDecoration | null {
	if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const deco = raw as Record<string, unknown>;

	if (typeof deco.id !== 'string' || deco.id.length === 0 || deco.id.length > MAX_ID_LENGTH) return null;
	if (typeof deco.url !== 'string' || !deco.url.startsWith('https://') || deco.url.length > MAX_URL_LENGTH) return null;

	return {
		url: deco.url,
		decoration: {
			id: deco.id,
			angle: clampNumber(deco.angle, -0.5, 0.5),
			flipH: deco.flipH === true,
			offsetX: clampNumber(deco.offsetX, -0.25, 0.25),
			offsetY: clampNumber(deco.offsetY, -0.25, 0.25),
			showBehind: deco.showBehind === true,
		},
	};
}

function sanitizeCatalogHost(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const host = value.trim().toLowerCase();
	if (host.length === 0 || host.length > 256 || /[\s/@?#\\]/.test(host)) return null;
	return host;
}

function sanitizeCatalogUrl(value: unknown): string | null {
	if (typeof value !== 'string' || !value.startsWith('https://') || value.length > MAX_URL_LENGTH) return null;
	return value;
}

/**
 * リモートサーバーの get-avatar-decorations が返した catalog entry を検証する。
 * name/id が保存できない entry だけを落とし、optional metadata は安全な値へ丸める。
 */
export function sanitizeRemoteAvatarDecorationCatalogEntry(raw: unknown): SanitizedRemoteAvatarDecorationCatalogEntry | null {
	if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const deco = raw as Record<string, unknown>;

	if (typeof deco.id !== 'string' || deco.id.length === 0 || deco.id.length > MAX_ID_LENGTH) return null;
	if (typeof deco.name !== 'string' || deco.name.trim().length === 0 || deco.name.length > 256) return null;

	return {
		id: deco.id,
		name: deco.name,
		description: typeof deco.description === 'string' && deco.description.length <= 2048 ? deco.description : '',
		category: typeof deco.category === 'string' && deco.category.length <= 128 ? deco.category : null,
		host: sanitizeCatalogHost(deco.host),
		url: sanitizeCatalogUrl(deco.url),
	};
}
