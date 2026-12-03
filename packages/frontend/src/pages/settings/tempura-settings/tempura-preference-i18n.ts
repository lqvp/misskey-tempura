/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { i18n } from '@/i18n.js';
import type { TempuraI18nText } from './preference-registry.js';

export function resolveTempuraI18nText(text: TempuraI18nText): string {
	if (typeof text === 'string') return i18n.t(text);

	// key と params は registry 側で型付け済み。ここでは union を i18n.t の overload に通すため実装シグネチャ相当へ寄せる。
	return (i18n.t as (key: string, args?: { readonly [_: string]: string | number }) => string)(text.key, text.params);
}
