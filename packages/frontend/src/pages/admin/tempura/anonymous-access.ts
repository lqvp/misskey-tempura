/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';

type AdminMetaResponse = Misskey.Endpoints['admin/meta']['res'];

export type AnonymousAccessFlagKey = Extract<keyof AdminMetaResponse, `allowAnonymous${string}`>;

// グループ自体の表示名と表示順は frontend の locale / layout が持つ。
// backend registry はフラグの所属グループを返し、この一覧は locale キーの型を固定する。
export const anonymousAccessGroupKeys = ['stats', 'federation', 'notes', 'users', 'userContents', 'discovery'] as const;
export type AnonymousAccessGroupKey = (typeof anonymousAccessGroupKeys)[number];
